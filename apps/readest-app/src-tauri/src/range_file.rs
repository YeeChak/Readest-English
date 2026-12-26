// Custom `rangefile` URI scheme that serves byte ranges of local files to the
// WebView WITHOUT using a `Range` request header.
//
// Why this exists: on Android the WebView mishandles `Range` requests served
// through `shouldInterceptRequest` — it re-applies the range offset to the
// already-sliced intercepted body (skips `start` bytes a second time), so any
// non-zero-start range served by the asset protocol returns corrupt data or
// `net::ERR_FAILED` (Chromium 40739128; tauri-apps/tauri#12019, #3725). That
// makes `RemoteFile`'s random-access reads unusable through the asset protocol
// on Android.
//
// This scheme sidesteps the bug by encoding the range in the URL query
// (`?path=..&start=..&end=..`) instead of a `Range` header. With no `Range`
// header present the WebView performs no offset re-application and delivers the
// 200 body verbatim, while the bytes still stream through the WebView network
// stack (not the slow Tauri IPC bridge). Security mirrors the asset protocol:
// only paths allowed by `asset_protocol_scope` are served.

use std::collections::VecDeque;
use std::fs::File;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;
use tauri::http::{Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext, UriSchemeResponder};

/// Scheme name; the WebView reaches it at `http://rangefile.localhost/`.
pub const SCHEME: &str = "rangefile";

/// Upper bound on bytes returned for a single request. `RemoteFile` already
/// chunks its reads well below this; the cap just bounds a pathological range.
const MAX_RANGE_LEN: u64 = 8 * 1024 * 1024;

/// Parsed `?path=..&start=..&end=..` query. `end` is inclusive (matches
/// `RemoteFile.fetchRangePart`); omitted `end` means "to EOF".
struct RangeQuery {
    path: PathBuf,
    start: u64,
    end: Option<u64>,
}

fn parse_query(uri_query: Option<&str>) -> Option<RangeQuery> {
    let query = uri_query?;
    let mut path: Option<PathBuf> = None;
    let mut start: u64 = 0;
    let mut end: Option<u64> = None;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let key = it.next().unwrap_or("");
        let val = it.next().unwrap_or("");
        match key {
            "path" => {
                let decoded = percent_encoding::percent_decode_str(val)
                    .decode_utf8_lossy()
                    .into_owned();
                if !decoded.is_empty() {
                    path = Some(PathBuf::from(decoded));
                }
            }
            "start" => start = val.parse().unwrap_or(0),
            "end" => end = val.parse().ok(),
            _ => {}
        }
    }
    Some(RangeQuery {
        path: path?,
        start,
        end,
    })
}

/// Defense-in-depth path guard, mirroring the asset protocol's `SafePathBuf`:
/// reject anything that isn't an absolute, traversal-free, NUL-free path BEFORE
/// the scope check. The scope's `is_allowed` already canonicalizes (resolving
/// `..`/symlinks) for existing files, so this is redundant for the security
/// outcome — but it fails closed and keeps the handler obviously-correct
/// instead of relying on that canonicalization subtlety.
pub(crate) fn is_safe_path(path: &Path) -> bool {
    path.is_absolute()
        && !path.to_string_lossy().contains('\0')
        && !path.components().any(|c| matches!(c, Component::ParentDir))
}

const MAX_FILES: usize = 32;

#[derive(PartialEq)]
struct Stamp {
    len: u64,
    modified: SystemTime,
    #[cfg(unix)]
    identity: (u64, u64),
    #[cfg(windows)]
    created: u64,
}

fn stamp(meta: &std::fs::Metadata) -> Option<Stamp> {
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;
    Some(Stamp {
        len: meta.len(),
        modified: meta.modified().ok()?,
        #[cfg(unix)]
        identity: (meta.dev(), meta.ino()),
        #[cfg(windows)]
        created: meta.creation_time(),
    })
}

struct CachedFile {
    requested: PathBuf,
    canonical: PathBuf,
    stamp: Stamp,
    file: Arc<File>,
}

#[derive(Default)]
struct Cache {
    generation: u64,
    files: VecDeque<CachedFile>,
}

type FileCache = Arc<Mutex<Cache>>;

pub(crate) fn install_cache<R: Runtime>(app: &AppHandle<R>) {
    let cache = FileCache::default();
    app.manage(cache.clone());
    // Revoke cached grants on *any* scope change, including in-flight opens.
    app.asset_protocol_scope().listen(move |_| {
        let mut cache = cache.lock().unwrap();
        cache.generation = cache.generation.wrapping_add(1);
        cache.files.clear();
    });
}

fn open_cached(
    cache: &FileCache,
    path: &Path,
    allowed: impl Fn(&Path) -> bool,
) -> Result<(Arc<File>, u64), StatusCode> {
    if !is_safe_path(path) {
        return Err(StatusCode::FORBIDDEN);
    }
    let current = path.metadata().ok().and_then(|m| stamp(&m));
    let generation = {
        let mut cache = cache.lock().unwrap();
        if let Some(i) = cache
            .files
            .iter()
            .position(|e| e.requested == path || e.canonical == path)
        {
            let entry = cache.files.remove(i).unwrap();
            if current.as_ref() == Some(&entry.stamp) {
                let result = (entry.file.clone(), entry.stamp.len);
                cache.files.push_back(entry);
                return Ok(result);
            }
        }
        cache.generation
    };
    // On a miss always open the resolved, authorized spelling. No cache lock
    // is held across scope checks, filesystem operations or positional reads.
    if !allowed(path) {
        return Err(StatusCode::FORBIDDEN);
    }
    fn status(e: io::Error) -> StatusCode {
        match e.kind() {
            io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
            io::ErrorKind::PermissionDenied => StatusCode::FORBIDDEN,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
    let canonical = path.canonicalize().map_err(status)?;
    if canonical != path && !allowed(&canonical) {
        return Err(StatusCode::FORBIDDEN);
    }
    let file = Arc::new(File::open(&canonical).map_err(status)?);
    let meta = file
        .metadata()
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let mut cache = cache.lock().unwrap();
    if cache.generation != generation {
        return Err(StatusCode::FORBIDDEN);
    }
    if let Some(stamp) = stamp(&meta) {
        cache
            .files
            .retain(|e| e.canonical != canonical && e.requested != path);
        if cache.files.len() >= MAX_FILES {
            cache.files.pop_front();
        }
        cache.files.push_back(CachedFile {
            requested: path.to_owned(),
            canonical,
            stamp,
            file: file.clone(),
        });
    }
    Ok((file, meta.len()))
}

fn read_window(file: &File, start: u64, len: usize) -> io::Result<Vec<u8>> {
    let mut buf = vec![0; len];
    let mut filled = 0;
    while filled < len {
        let offset = start + filled as u64;
        let out = &mut buf[filled..];
        #[cfg(unix)]
        let read = std::os::unix::fs::FileExt::read_at(file, out, offset);
        #[cfg(windows)]
        let read = std::os::windows::fs::FileExt::seek_read(file, out, offset);
        #[cfg(not(any(unix, windows)))]
        let read = {
            use std::io::{Read, Seek, SeekFrom};
            static SEEK: Mutex<()> = Mutex::new(());
            let _guard = SEEK.lock().unwrap();
            let mut cursor = file;
            cursor.seek(SeekFrom::Start(offset))?;
            cursor.read(out)
        };
        match read {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    buf.truncate(filled);
    Ok(buf)
}

pub fn handle<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    // Only Android calls this off the UI thread (`shouldInterceptRequest` runs
    // on a WebView worker). On iOS/macOS WKWebView invokes the scheme handler
    // on the MAIN thread, so responding inline blocked the UI for the whole
    // scope check + file read: `is_allowed` canonicalizes (realpath/getattrlist
    // on every component) and the range read follows, which on a large book or
    // a not-yet-materialized iCloud file is easily past the 2s hang threshold.
    // The scheme is registered asynchronously precisely so the responder can
    // outlive this call, so hand the blocking work to the runtime's blocking
    // pool and return immediately.
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(build_response(&app, &request));
    });
}

fn cors_origin(request: &Request<Vec<u8>>) -> String {
    request
        .headers()
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "*".to_string())
}

fn error(origin: &str, status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", origin)
        .header("Cache-Control", "no-store")
        .body(Vec::new())
        .unwrap()
}

fn build_response<R: Runtime>(app: &AppHandle<R>, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = cors_origin(request);

    let query = match parse_query(request.uri().query()) {
        Some(q) => q,
        None => return error(&origin, StatusCode::BAD_REQUEST),
    };

    let cache = app.state::<FileCache>();
    let (file, total) = match open_cached(&cache, &query.path, |path| {
        app.asset_protocol_scope().is_allowed(path)
    }) {
        Ok(result) => result,
        Err(status) => return error(&origin, status),
    };

    let start = query.start;
    // Preserve the zero-byte size probe on an empty file.
    if start >= total.max(1) || query.end.is_some_and(|end| end < start) {
        return error(&origin, StatusCode::RANGE_NOT_SATISFIABLE);
    }
    let end_exclusive = query
        .end
        .map_or(total, |end| end.saturating_add(1).min(total));
    let nbytes = (end_exclusive - start).min(MAX_RANGE_LEN);

    let buf = match read_window(&file, start, nbytes as usize) {
        Ok(buf) => buf,
        Err(_) => {
            cache
                .lock()
                .unwrap()
                .files
                .retain(|e| !Arc::ptr_eq(&e.file, &file));
            return error(&origin, StatusCode::INTERNAL_SERVER_ERROR);
        }
    };

    // 200 (not 206) and NO `Content-Range`: the range was carried in the URL,
    // not a `Range` header, so the WebView delivers this body verbatim.
    Response::builder()
        .status(StatusCode::OK)
        .header("Access-Control-Allow-Origin", origin)
        .header(
            "Access-Control-Expose-Headers",
            "X-Total-Size, Content-Length",
        )
        .header("Content-Type", "application/octet-stream")
        .header("Content-Length", buf.len().to_string())
        .header("X-Total-Size", total.to_string())
        .header("Cache-Control", "no-store")
        .body(buf)
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_positional_reads_and_invalidation() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let bytes: Vec<u8> = (0..8192).map(|i| (i % 251) as u8).collect();
        std::fs::write(&path, &bytes).unwrap();
        let cache = FileCache::default();
        let (first, _) = open_cached(&cache, &path, |_| true).unwrap();
        std::thread::scope(|scope| {
            for i in 0..16 {
                let (file, _) =
                    open_cached(&cache, &path, |_| panic!("unexpected scope miss")).unwrap();
                assert!(Arc::ptr_eq(&file, &first));
                let expected = &bytes[i * 100..i * 100 + 1024];
                scope.spawn(move || {
                    assert_eq!(read_window(&file, i as u64 * 100, 1024).unwrap(), expected)
                });
            }
        });
        std::fs::write(&path, b"updated").unwrap();
        assert_eq!(
            open_cached(&cache, &path, |_| false).unwrap_err(),
            StatusCode::FORBIDDEN
        );
        // PathBuf::join normalizes ".." on Windows verbatim paths. Pass the
        // raw request spelling to actually exercise the traversal check.
        #[cfg(windows)]
        let traversal = Path::new(r"C:\books\..\book");
        #[cfg(not(windows))]
        let traversal = Path::new("/books/../book");
        assert_eq!(
            open_cached(&cache, traversal, |_| true).unwrap_err(),
            StatusCode::FORBIDDEN
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn evicts_the_least_recently_used_descriptor() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let cache = FileCache::default();
        for n in 0..=MAX_FILES {
            if n == MAX_FILES {
                open_cached(&cache, &dir.join("0"), |_| panic!("not cached")).unwrap();
            }
            let path = dir.join(n.to_string());
            std::fs::write(&path, [0]).unwrap();
            open_cached(&cache, &path, |_| true).unwrap();
        }
        assert_eq!(cache.lock().unwrap().files.len(), MAX_FILES);
        assert!(open_cached(&cache, &dir.join("0"), |_| false).is_ok());
        assert_eq!(
            open_cached(&cache, &dir.join("1"), |_| false).unwrap_err(),
            StatusCode::FORBIDDEN
        );
        drop(cache);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn parses_path_start_end() {
        let q = parse_query(Some("path=%2Fbooks%2Fa.epub&start=1024&end=2047")).unwrap();
        assert_eq!(q.path, PathBuf::from("/books/a.epub"));
        assert_eq!(q.start, 1024);
        assert_eq!(q.end, Some(2047));
    }

    #[test]
    fn decodes_utf8_path() {
        // encodeURIComponent("/书/堂吉诃德.mobi")
        let q = parse_query(Some(
            "path=%2F%E4%B9%A6%2F%E5%A0%82%E5%90%89%E8%AF%83%E5%BE%B7.mobi&start=0&end=0",
        ))
        .unwrap();
        assert_eq!(q.path, PathBuf::from("/书/堂吉诃德.mobi"));
    }

    #[test]
    fn missing_path_is_none() {
        assert!(parse_query(Some("start=0&end=10")).is_none());
        assert!(parse_query(None).is_none());
    }

    #[test]
    fn end_omitted_means_eof() {
        let q = parse_query(Some("path=%2Fa&start=5")).unwrap();
        assert_eq!(q.start, 5);
        assert_eq!(q.end, None);
    }

    #[test]
    fn ampersand_and_equals_in_path_are_percent_encoded() {
        // encodeURIComponent("/a&b=c.epub") -> %2Fa%26b%3Dc.epub
        let q = parse_query(Some("path=%2Fa%26b%3Dc.epub&start=0")).unwrap();
        assert_eq!(q.path, PathBuf::from("/a&b=c.epub"));
    }

    #[test]
    fn safe_path_accepts_absolute_traversal_free() {
        let root = std::env::temp_dir();
        assert!(is_safe_path(&root.join("Readest/Books/a.epub")));
        assert!(is_safe_path(&root.join("书/堂吉诃德.mobi")));
    }

    #[test]
    fn safe_path_rejects_parent_dir_traversal() {
        assert!(!is_safe_path(Path::new(
            "/data/user/0/com.bilingify.readest/Readest/../../../../etc/passwd"
        )));
        assert!(!is_safe_path(Path::new("/a/../b")));
    }

    #[test]
    fn safe_path_rejects_relative_and_nul() {
        assert!(!is_safe_path(Path::new("data/x/a.epub"))); // not absolute
        assert!(!is_safe_path(Path::new("a.epub")));
        assert!(!is_safe_path(Path::new("/data/a\0b.epub"))); // NUL byte
    }
}
