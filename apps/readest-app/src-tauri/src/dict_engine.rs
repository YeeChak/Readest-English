//! StarDict data is immutable while open. Close the handle before replacing
//! dictionary files, especially before modifying a mapped file in place.
use anyhow::{anyhow, ensure, Context, Result};
use flate2::{bufread::GzDecoder, read::DeflateDecoder};
use memmap2::Mmap;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
};
use tauri::{AppHandle, Manager, Runtime, State};

const MAX_ENTRY: usize = 8 * 1024 * 1024;
const CACHE_ENTRIES: usize = 512;
const CACHE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictOpenInfo {
    dict_id: String,
    bookname: String,
    wordcount: usize,
    idxfilesize: u64,
    idxoffsetbits: u32,
    sametypesequence: String,
    synonym_count: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct DictEntry {
    headword: String,
    definition: String,
    // StarDict field code. Markup is untrusted and must be sanitized by the renderer.
    format: char,
    #[serde(skip_serializing_if = "Option::is_none")]
    phonetic: Option<String>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictEngineStats {
    open_dict_count: usize,
    cached_entries: usize,
    cache_hits: u64,
    cache_misses: u64,
    estimated_index_bytes: usize,
}

enum Body {
    Plain,
    Gzip,
    DictZip {
        chunk_len: usize,
        offsets: Vec<usize>,
    },
}

fn take<'a>(input: &mut &'a [u8], n: usize) -> Result<&'a [u8]> {
    input.split_off(..n).context("truncated dictionary record")
}

fn terminated<'a>(input: &mut &'a [u8]) -> Result<&'a [u8]> {
    let n = input
        .iter()
        .position(|b| *b == 0)
        .context("unterminated field")?;
    Ok(&take(input, n + 1)?[..n])
}

fn le16(input: &mut &[u8]) -> Result<usize> {
    Ok(u16::from_le_bytes(take(input, 2)?.try_into()?) as usize)
}

fn be32(input: &mut &[u8]) -> Result<u32> {
    Ok(u32::from_be_bytes(take(input, 4)?.try_into()?))
}

impl Body {
    fn parse(data: &[u8]) -> Result<Self> {
        if !data.starts_with(&[31, 139]) {
            return Ok(Self::Plain);
        }
        // The bufread decoder consumes exactly the header (including optional
        // filename, comment and CRC) without reading the first deflate block.
        let decoder = GzDecoder::new(data);
        let header = decoder.header().context("invalid gzip header")?;
        let mut extra = header.extra().unwrap_or_default();
        while !extra.is_empty() {
            let tag = take(&mut extra, 2)?;
            let len = le16(&mut extra)?;
            let mut field = take(&mut extra, len)?;
            if tag != b"RA" {
                continue;
            }
            ensure!(le16(&mut field)? == 1, "unsupported DictZip version");
            let chunk_len = le16(&mut field)?;
            let count = le16(&mut field)?;
            ensure!(
                chunk_len > 0 && count > 0 && field.len() == count * 2,
                "bad DictZip table"
            );
            let mut offset = data.len() - decoder.get_ref().len();
            let mut offsets = Vec::with_capacity(count + 1);
            offsets.push(offset);
            for _ in 0..count {
                let size = le16(&mut field)?;
                offset = offset
                    .checked_add(size)
                    .context("DictZip offset overflow")?;
                ensure!(size > 0 && offset <= data.len() - 8, "bad DictZip chunk");
                offsets.push(offset);
            }
            return Ok(Self::DictZip { chunk_len, offsets });
        }
        Ok(Self::Gzip)
    }

    fn read(&self, data: &[u8], offset: u64, size: u32) -> Result<Vec<u8>> {
        let size = size as usize;
        ensure!(size <= MAX_ENTRY, "oversized entry");
        let end = offset
            .checked_add(size as u64)
            .context("entry offset overflow")?;
        if size == 0 {
            return Ok(Vec::new());
        }
        let mut buf = vec![0; size];
        match self {
            Self::Plain => {
                let bytes = data
                    .get(usize::try_from(offset)?..usize::try_from(end)?)
                    .context("entry outside dictionary")?;
                buf.copy_from_slice(bytes);
            }
            Self::Gzip => {
                let mut gzip = flate2::read::MultiGzDecoder::new(data);
                skip(&mut gzip, offset)?;
                gzip.read_exact(&mut buf)?;
            }
            Self::DictZip { chunk_len, offsets } => {
                let mut pos = usize::try_from(offset)?;
                let mut out = buf.as_mut_slice();
                while !out.is_empty() {
                    let i = pos / chunk_len;
                    ensure!(i < offsets.len() - 1, "entry outside DictZip table");
                    let chunk = &data[offsets[i]..offsets[i + 1]];
                    let mut decoder = DeflateDecoder::new(chunk);
                    let within = pos % chunk_len;
                    skip(&mut decoder, within as u64)?;
                    // Non-final chunks end with Z_FULL_FLUSH, not BFINAL.
                    // Only request the exact bytes we need from this chunk.
                    let n = out.len().min(chunk_len - within);
                    decoder.read_exact(&mut out[..n])?;
                    out = &mut out[n..];
                    pos = pos.checked_add(n).context("offset overflow")?;
                }
            }
        }
        Ok(buf)
    }
}

fn skip(reader: &mut impl Read, len: u64) -> Result<()> {
    ensure!(
        io::copy(&mut reader.take(len), &mut io::sink())? == len,
        "short dictionary stream"
    );
    Ok(())
}

fn decode(headword: &str, mut bytes: &[u8], seq: &str) -> Result<DictEntry> {
    let mut types = seq.bytes().peekable();
    let mut fields = Vec::new();
    let mut format = None;
    let mut phonetic = Vec::new();
    loop {
        let (kind, last) = if seq.is_empty() {
            if bytes.is_empty() {
                break;
            }
            (take(&mut bytes, 1)?[0], false)
        } else if let Some(kind) = types.next() {
            (kind, types.peek().is_none())
        } else {
            break;
        };
        ensure!(kind.is_ascii_alphabetic(), "invalid field type");
        let field = if last {
            std::mem::take(&mut bytes)
        } else if kind.is_ascii_uppercase() {
            let len = be32(&mut bytes)?;
            take(&mut bytes, len as usize)?
        } else {
            terminated(&mut bytes)?
        };
        if kind.is_ascii_uppercase() {
            continue;
        } // binary image/audio
        let text = String::from_utf8_lossy(field);
        let text = text.trim_end_matches('\0').trim();
        if text.is_empty() {
            continue;
        }
        if matches!(kind, b't' | b'y') {
            phonetic.push(text.to_owned());
        } else {
            format.get_or_insert(char::from(kind));
            fields.push(text.to_owned());
        }
    }
    let phonetic = (!phonetic.is_empty()).then(|| phonetic.join(" "));
    Ok(DictEntry {
        headword: headword.to_owned(),
        definition: if fields.is_empty() {
            phonetic.clone().unwrap_or_default()
        } else {
            fields.join("\n")
        },
        format: format.unwrap_or(if phonetic.is_some() { 't' } else { 'm' }),
        phonetic,
    })
}

// Row numbers stay in original .idx order so .syn references survive sorting.
// Store strings in one arena, reusing lowercase spellings for display when possible.
struct Row {
    offset: u64,
    size: u32,
    name: Name,
}

#[derive(Clone, Copy)]
struct Name {
    start: u32,
    len: u32,
}

impl Name {
    fn store(arena: &mut String, text: &str) -> Result<Self> {
        let start = arena.len().try_into()?;
        arena.push_str(text);
        ensure!(arena.len() <= u32::MAX as usize, "index too large");
        Ok(Self {
            start,
            len: text.len() as u32,
        })
    }
    fn get(self, arena: &str) -> &str {
        &arena[self.start as usize..(self.start + self.len) as usize]
    }
}

struct Key {
    folded: Name,
    display: Name,
    row: u32,
}

#[derive(Default)]
struct Index {
    arena: String,
    rows: Vec<Row>,
    keys: Vec<Key>,
}

impl Index {
    fn parse(&mut self, mut bytes: &[u8], bits: u32, synonyms: bool) -> Result<()> {
        while !bytes.is_empty() {
            let text = std::str::from_utf8(terminated(&mut bytes)?)?;
            ensure!(!text.is_empty(), "empty index key");
            let display = Name::store(&mut self.arena, text)?;
            let lower = text.to_lowercase();
            let folded = if lower == text {
                display
            } else {
                Name::store(&mut self.arena, &lower)?
            };
            let row = if synonyms {
                let row = be32(&mut bytes)?;
                ensure!((row as usize) < self.rows.len(), "invalid synonym target");
                row
            } else {
                let offset = if bits == 64 {
                    u64::from_be_bytes(take(&mut bytes, 8)?.try_into()?)
                } else {
                    u64::from(be32(&mut bytes)?)
                };
                let size = be32(&mut bytes)?;
                let row = self.rows.len().try_into()?;
                self.rows.push(Row {
                    offset,
                    size,
                    name: display,
                });
                row
            };
            self.keys.push(Key {
                folded,
                display,
                row,
            });
        }
        Ok(())
    }

    fn lower_bound(&self, key: &str) -> &[Key] {
        let start = self
            .keys
            .partition_point(|k| k.folded.get(&self.arena) < key);
        &self.keys[start..]
    }

    fn prefix(&self, prefix: &str, limit: usize) -> Vec<String> {
        let prefix = prefix.to_lowercase();
        let mut previous = None;
        self.lower_bound(&prefix)
            .iter()
            .take_while(|k| k.folded.get(&self.arena).starts_with(&prefix))
            .filter(|k| {
                let word = k.folded.get(&self.arena);
                previous.replace(word) != Some(word)
            })
            .take(limit)
            .map(|k| k.display.get(&self.arena).to_owned())
            .collect()
    }

    fn bytes(&self) -> usize {
        self.arena.capacity()
            + self.rows.capacity() * size_of::<Row>()
            + self.keys.capacity() * size_of::<Key>()
    }
}

#[derive(Default)]
struct Cache {
    entries: HashMap<u32, (u64, DictEntry)>,
    hits: u64,
    misses: u64,
    bytes: usize,
}

impl DictEntry {
    fn bytes(&self) -> usize {
        self.headword.len() + self.definition.len() + self.phonetic.as_ref().map_or(0, String::len)
    }
}

impl Cache {
    fn get(&mut self, row: u32) -> Option<DictEntry> {
        if let Some((time, entry)) = self.entries.get_mut(&row) {
            self.hits += 1;
            *time = self.hits + self.misses;
            return Some(entry.clone());
        }
        self.misses += 1;
        None
    }

    fn insert(&mut self, row: u32, entry: &DictEntry) {
        if self.entries.contains_key(&row) || entry.bytes() > CACHE_BYTES {
            return;
        }
        while self.entries.len() >= CACHE_ENTRIES || self.bytes + entry.bytes() > CACHE_BYTES {
            let Some((&oldest, _)) = self.entries.iter().min_by_key(|(_, (time, _))| *time) else {
                break;
            };
            self.bytes -= self.entries.remove(&oldest).unwrap().1.bytes();
        }
        self.bytes += entry.bytes();
        self.entries
            .insert(row, (self.hits + self.misses, entry.clone()));
    }
}

struct Dictionary {
    info: DictOpenInfo,
    index: Index,
    data: Mmap,
    body: Body,
    cache: Mutex<Cache>,
}

fn mapped(path: &Path) -> Result<Mmap> {
    let file = File::open(path)?;
    ensure!(
        file.metadata()?.is_file(),
        "expected regular dictionary file"
    );
    // SAFETY: read-only mappings of installed dictionary files. The caller
    // must close the handle before editing or truncating any component.
    Ok(unsafe { Mmap::map(&file)? })
}

impl Dictionary {
    fn open(dict_id: String, path: &Path, allowed: impl Fn(&Path) -> bool) -> Result<Self> {
        ensure!(
            crate::range_file::is_safe_path(path)
                && path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("ifo")),
            "invalid .ifo path"
        );
        let resolve = |path: PathBuf| -> Result<PathBuf> {
            let resolved = path.canonicalize()?;
            ensure!(allowed(&resolved), "dictionary file outside asset scope");
            ensure!(resolved.is_file(), "expected regular dictionary file");
            Ok(resolved)
        };
        let ifo = resolve(path.to_owned())?;
        let mut text = String::new();
        File::open(&ifo)?
            .take(1024 * 1024 + 1)
            .read_to_string(&mut text)?;
        ensure!(text.len() <= 1024 * 1024, "oversized .ifo");
        let meta: HashMap<_, _> = text
            .lines()
            .filter_map(|s| s.split_once('='))
            .map(|(k, v)| (k.trim(), v.trim()))
            .collect();
        let bits = meta.get("idxoffsetbits").unwrap_or(&"32").parse()?;
        ensure!(matches!(bits, 32 | 64), "unsupported idxoffsetbits");
        let idx_path = resolve(ifo.with_extension("idx"))?;
        let idx = mapped(&idx_path)?;
        let idxfilesize = meta
            .get("idxfilesize")
            .context("missing idxfilesize")?
            .parse()?;
        ensure!(idxfilesize == idx.len() as u64, "idxfilesize mismatch");
        let wordcount = meta
            .get("wordcount")
            .context("missing wordcount")?
            .parse()?;
        let mut index = Index::default();
        index.parse(&idx, bits, false)?;
        ensure!(index.rows.len() == wordcount, "wordcount mismatch");
        let syn = ifo.with_extension("syn");
        if syn.try_exists()? {
            index.parse(&mapped(&resolve(syn)?)?, bits, true)?;
        }
        let arena = &index.arena;
        index
            .keys
            .sort_by(|a, b| a.folded.get(arena).cmp(b.folded.get(arena)));
        let info = DictOpenInfo {
            dict_id,
            bookname: meta
                .get("bookname")
                .context("missing bookname")?
                .to_string(),
            wordcount,
            idxfilesize,
            idxoffsetbits: bits,
            sametypesequence: meta.get("sametypesequence").unwrap_or(&"").to_string(),
            synonym_count: index.keys.len() - wordcount,
        };
        let plain = ifo.with_extension("dict");
        let body_path = if plain.try_exists()? {
            plain
        } else {
            ifo.with_extension("dict.dz")
        };
        let data = mapped(&resolve(body_path)?)?;
        let body = Body::parse(&data)?;
        Ok(Self {
            info,
            index,
            data,
            body,
            cache: Mutex::default(),
        })
    }

    fn entry(&self, id: u32) -> Result<DictEntry> {
        if let Some(hit) = self.cache.lock().unwrap().get(id) {
            return Ok(hit);
        }
        let row = &self.index.rows[id as usize];
        let bytes = self.body.read(&self.data, row.offset, row.size)?;
        let entry = decode(
            row.name.get(&self.index.arena),
            &bytes,
            &self.info.sametypesequence,
        )?;
        self.cache.lock().unwrap().insert(id, &entry);
        Ok(entry)
    }

    fn lookup(&self, candidates: &[String], limit: usize) -> Result<Vec<DictEntry>> {
        let mut results = Vec::new();
        if limit == 0 {
            return Ok(results);
        }
        let mut seen = HashSet::new();
        let mut bytes = 0;
        let mut collect = |k: &Key| -> Result<bool> {
            if seen.insert(k.row) {
                let entry = self.entry(k.row)?;
                bytes += entry.bytes();
                ensure!(bytes <= 32 * 1024 * 1024, "lookup result too large");
                results.push(entry);
            }
            Ok(results.len() == limit)
        };
        let index = &self.index;
        ensure!(candidates.len() <= 256, "too many dictionary candidates");
        let mut matched = false;
        for candidate in candidates {
            let word = candidate.trim().to_lowercase();
            for key in index
                .lower_bound(&word)
                .iter()
                .take_while(|k| k.folded.get(&index.arena) == word)
            {
                matched = true;
                if collect(key)? {
                    return Ok(results);
                }
            }
        }
        // Try a single typo only after exhausting the caller's ranked variants.
        // Restrict the search to the same initial to avoid a full index scan.
        if !matched {
            for candidate in candidates {
                let word = candidate.trim().to_lowercase();
                if !(4..=64).contains(&word.chars().count()) {
                    continue;
                }
                let initial = word.chars().next().unwrap().to_string();
                for key in index.lower_bound(&initial) {
                    let text = key.folded.get(&index.arena);
                    if !text.starts_with(&initial) {
                        break;
                    }
                    if near(&word, text) && collect(key)? {
                        return Ok(results);
                    }
                }
            }
        }
        Ok(results)
    }
}

fn near(a: &str, b: &str) -> bool {
    let mut a = a.chars();
    let mut b = b.chars();
    loop {
        let (x, y) = (a.next(), b.next());
        if x != y {
            return a.as_str() == b.as_str()
                || a.clone().eq(y.into_iter().chain(b.clone()))
                || b.clone().eq(x.into_iter().chain(a.clone()))
                || (a.next() == y && b.next() == x && a.as_str() == b.as_str());
        }
        if x.is_none() {
            return true;
        }
    }
}

#[derive(Default)]
pub struct Registry(RwLock<HashMap<String, Arc<Dictionary>>>);

impl Registry {
    fn get(&self, id: &str) -> Result<Arc<Dictionary>, String> {
        self.0
            .read()
            .map_err(|_| "dictionary registry poisoned")?
            .get(id)
            .cloned()
            .ok_or_else(|| format!("dictionary not open: {id}"))
    }
}

async fn blocking<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn dict_open_stardict<R: Runtime>(
    app: AppHandle<R>,
    dict_id: String,
    ifo_path: String,
) -> Result<DictOpenInfo, String> {
    blocking(move || {
        let scope = app.asset_protocol_scope();
        let dict = Dictionary::open(dict_id.clone(), Path::new(&ifo_path), |p| {
            scope.is_allowed(p)
        })?;
        let info = dict.info.clone();
        app.state::<Registry>()
            .0
            .write()
            .map_err(|_| anyhow!("dictionary registry poisoned"))?
            .insert(dict_id, Arc::new(dict));
        Ok(info)
    })
    .await
}

#[tauri::command]
pub async fn dict_lookup(
    registry: State<'_, Registry>,
    dict_id: String,
    candidates: Vec<String>,
    max_results: Option<usize>,
) -> Result<Vec<DictEntry>, String> {
    let dict = registry.get(&dict_id)?;
    blocking(move || dict.lookup(&candidates, max_results.unwrap_or(16).min(512))).await
}

#[tauri::command]
pub async fn dict_prefix_search(
    registry: State<'_, Registry>,
    dict_id: String,
    prefix: String,
    limit: Option<usize>,
) -> Result<Vec<String>, String> {
    let dict = registry.get(&dict_id)?;
    blocking(move || Ok(dict.index.prefix(&prefix, limit.unwrap_or(20).min(512)))).await
}

#[tauri::command]
pub fn dict_close(registry: State<'_, Registry>, dict_id: String) -> Result<bool, String> {
    Ok(registry
        .0
        .write()
        .map_err(|_| "dictionary registry poisoned")?
        .remove(&dict_id)
        .is_some())
}

#[tauri::command]
pub fn dict_engine_stats(registry: State<'_, Registry>) -> Result<DictEngineStats, String> {
    let dicts = registry
        .0
        .read()
        .map_err(|_| "dictionary registry poisoned")?;
    let mut stats = DictEngineStats {
        open_dict_count: dicts.len(),
        ..Default::default()
    };
    for dict in dicts.values() {
        let cache = dict.cache.lock().map_err(|_| "dictionary cache poisoned")?;
        stats.cached_entries += cache.entries.len();
        stats.cache_hits += cache.hits;
        stats.cache_misses += cache.misses;
        stats.estimated_index_bytes += dict.index.bytes();
    }
    Ok(stats)
}
#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{Compress, Compression, FlushCompress, GzBuilder};
    use std::{fs, io::Write, time::Instant};

    fn gzip(data: &[u8]) -> Vec<u8> {
        let mut writer = GzBuilder::new().write(Vec::new(), Compression::default());
        writer.write_all(data).unwrap();
        writer.finish().unwrap()
    }

    fn dictzip(data: &[u8]) -> Vec<u8> {
        const CHUNK: usize = 7;
        let mut compressor = Compress::new(Compression::default(), false);
        let mut compressed = Vec::with_capacity(2048);
        let mut table = vec![1, 0, CHUNK as u8, 0, data.len().div_ceil(CHUNK) as u8, 0];
        for part in data.chunks(CHUNK) {
            let start = compressed.len();
            compressor
                .compress_vec(part, &mut compressed, FlushCompress::Full)
                .unwrap();
            table.extend_from_slice(&((compressed.len() - start) as u16).to_le_bytes());
        }
        compressor
            .compress_vec(&[], &mut compressed, FlushCompress::Finish)
            .unwrap();
        let mut extra = b"AB\x01\0zRA".to_vec();
        extra.extend_from_slice(&(table.len() as u16).to_le_bytes());
        extra.extend(table);
        let mut bytes = GzBuilder::new()
            .extra(extra)
            .filename("test.dict")
            .comment("test")
            .write(Vec::new(), Compression::default())
            .finish()
            .unwrap();
        let header_len = bytes.len() - GzDecoder::new(&bytes[..]).get_ref().len();
        bytes.truncate(header_len);
        bytes.extend(compressed);
        let complete = gzip(data);
        bytes.extend(&complete[complete.len() - 8..]);
        bytes
    }

    fn fixture(bits: u32, compressed: bool) -> (PathBuf, Dictionary) {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let path = dir.join("test.ifo");
        let mut idx = Vec::new();
        let mut data = Vec::new();
        for (name, entry) in [
            ("Zebra", "z\0striped animal"),
            ("Apple", "æpl\0a delicious fruit"),
            ("apply", "ə\0use"),
        ] {
            idx.extend(name.as_bytes());
            idx.push(0);
            if bits == 64 {
                idx.extend((data.len() as u64).to_be_bytes());
            } else {
                idx.extend((data.len() as u32).to_be_bytes());
            }
            idx.extend((entry.len() as u32).to_be_bytes());
            data.extend(entry.as_bytes());
        }
        fs::write(&path, format!("StarDict's dict ifo file\nversion=3.0.0\nbookname=test\nwordcount=3\nidxfilesize={}\nidxoffsetbits={bits}\nsametypesequence=tm\n", idx.len())).unwrap();
        fs::write(path.with_extension("idx"), idx).unwrap();
        fs::write(path.with_extension("syn"), b"fruit\0\0\0\0\x01").unwrap();
        if compressed {
            fs::write(path.with_extension("dict.dz"), dictzip(&data)).unwrap();
        } else {
            fs::write(path.with_extension("dict"), data).unwrap();
        }
        assert!(Dictionary::open("test".into(), &path, |p| !p.ends_with("test.syn")).is_err());
        let dict = Dictionary::open("test".into(), &path, |_| true).unwrap();
        (dir, dict)
    }

    #[test]
    fn stardict_round_trip() {
        for (bits, compressed) in [(32, false), (64, true)] {
            let (dir, dict) = fixture(bits, compressed);
            assert_eq!(dict.info.synonym_count, 1);
            assert_eq!(dict.index.prefix("Ap", 10), ["Apple", "apply"]);
            assert_eq!(dict.index.prefix("fr", 1), ["fruit"]);
            let entries = dict
                .lookup(&["FRUIT".into(), "apple".into(), "Zebra".into()], 2)
                .unwrap();
            assert_eq!(entries.len(), 2);
            assert_eq!(entries[0].headword, "Apple");
            assert_eq!(entries[0].phonetic.as_deref(), Some("æpl"));
            assert_eq!(entries[0].definition, "a delicious fruit");
            assert_eq!(entries[1].definition, "striped animal");
            assert_eq!(dict.lookup(&["aPPLe".into()], 1).unwrap()[0].format, 'm');
            assert_eq!(dict.cache.lock().unwrap().hits, 1);
            assert_eq!(
                dict.lookup(&["applle".into()], 1).unwrap()[0].headword,
                "Apple"
            );
            assert!(dict.lookup(&["missing".into()], 1).unwrap().is_empty());
            drop(dict);
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn warm_lookup_latency() {
        let (dir, dict) = fixture(64, true);
        let candidates = ["apple".to_owned()];
        dict.lookup(&candidates, 1).unwrap();
        let start = Instant::now();
        for _ in 0..10_000 {
            std::hint::black_box(dict.lookup(&candidates, 1).unwrap());
        }
        println!(
            "StarDict warm lookup: {:.3} µs/op (10000 iterations)",
            start.elapsed().as_secs_f64() * 100.
        );
        assert_eq!(dict.cache.lock().unwrap().hits, 10_000);
        drop(dict);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn gzip_fallback_and_independent_chunks() {
        let text = b"0123456789abcdefghi";
        for mut data in [gzip(text), dictzip(text)] {
            let mut all = Vec::new();
            GzDecoder::new(&data[..]).read_to_end(&mut all).unwrap();
            assert_eq!(all, text);
            let body = Body::parse(&data).unwrap();
            if let Body::DictZip { offsets, .. } = &body {
                data[offsets[0]..offsets[1]].fill(255);
            }
            assert_eq!(body.read(&data, 9, 9).unwrap(), &text[9..18]);
            assert!(body.read(&data, 17, 4).is_err());
            assert!(body.read(&data, u64::MAX, 1).is_err());
        }
        let bytes = dictzip(text);
        assert!(Body::parse(&bytes[..21]).is_err());
    }

    #[test]
    fn fields_and_invalid_records() {
        let entry = decode("w", b"P\0\0\0\x02abthuh\0h<b>def</b>\0", "").unwrap();
        assert_eq!(entry.phonetic.as_deref(), Some("huh"));
        assert_eq!(entry.format, 'h');
        assert_eq!(entry.definition, "<b>def</b>");
        assert!(decode("w", b"bad", "tm").is_err());
        assert!(Index::default().parse(b"bad\0\x01", 64, false).is_err());
        assert!(Index::default().parse(b"bad\0\0\0\0\0", 32, true).is_err());
        let mut cache = Cache::default();
        for row in 0..CACHE_ENTRIES as u32 {
            assert!(cache.get(row).is_none());
            cache.insert(row, &entry);
        }
        assert!(cache.get(0).is_some());
        cache.insert(999, &entry);
        assert!(cache.get(1).is_none());
        assert!(cache.get(0).is_some());
    }
}
