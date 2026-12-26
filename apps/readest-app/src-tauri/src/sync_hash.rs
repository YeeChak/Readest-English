//! File hashing stays on the native side, including the filesystem scope check.
use futures_util::{stream, StreamExt};
use localsend::{crypto::hash::sha256_file_content, model::transfer::FileContent};
use serde::Serialize;
use std::{path::Path, time::UNIX_EPOCH};
use tauri::{AppHandle, Runtime};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

const PARALLELISM: usize = 4;
static SLOTS: Semaphore = Semaphore::const_new(PARALLELISM);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHashResult {
    sha256_hex: String,
    size_bytes: u64,
    mtime_ms: u64,
}

#[derive(Serialize)]
pub struct FileHashBatchItem {
    path: String,
    result: Option<FileHashResult>,
    error: Option<String>,
}

async fn hash_path(path: &Path) -> anyhow::Result<FileHashResult> {
    let before = std::fs::metadata(path)?;
    anyhow::ensure!(before.is_file(), "expected a regular file");
    let modified = before.modified()?;
    // LocalSend already uses RustCrypto sha2, streams in 512 KiB blocks,
    // and propagates IO errors. Use the path variant, never buffer a book.
    let hashed = std::cell::Cell::new(0);
    let sha256_hex = sha256_file_content(
        FileContent::Path(path.to_owned()),
        &CancellationToken::new(),
        |n| hashed.set(n),
    )
    .await?;
    let after = std::fs::metadata(path)?;
    anyhow::ensure!(
        before.len() == hashed.get()
            && after.len() == hashed.get()
            && modified == after.modified()?,
        "file changed during hashing"
    );
    Ok(FileHashResult {
        sha256_hex,
        size_bytes: hashed.get(),
        mtime_ms: modified
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
    })
}

#[tauri::command]
pub async fn hash_file_sha256<R: Runtime>(
    app: AppHandle<R>,
    path: String,
) -> Result<FileHashResult, String> {
    let permit = SLOTS.acquire().await.map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let path =
            crate::transfer_file::ensure_path_allowed(&app, &path).map_err(|e| e.to_string())?;
        tokio::runtime::Handle::current()
            .block_on(hash_path(&path))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn hash_files_batch<R: Runtime>(
    app: AppHandle<R>,
    paths: Vec<String>,
) -> Result<Vec<FileHashBatchItem>, String> {
    // Preserve input order and report individual errors without dropping successes.
    Ok(stream::iter(paths)
        .map(|path| {
            let app = app.clone();
            async move {
                let (result, error) = match hash_file_sha256(app, path.clone()).await {
                    Ok(result) => (Some(result), None),
                    Err(e) => (None, Some(e)),
                };
                FileHashBatchItem {
                    path,
                    result,
                    error,
                }
            }
        })
        .buffered(PARALLELISM)
        .collect()
        .await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn sha256_known_vectors() {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        for (input, expected) in [
            (
                vec![],
                "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
            ),
            (
                b"abc".to_vec(),
                "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            ),
            (
                vec![b'a'; 1_000_000],
                "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0",
            ),
        ] {
            std::fs::write(&path, &input).unwrap();
            let result = hash_path(&path).await.unwrap();
            assert_eq!(result.sha256_hex, expected);
            assert_eq!(result.size_bytes, input.len() as u64);
            assert!(result.mtime_ms > 0);
        }
        std::fs::remove_file(&path).unwrap();
        assert!(hash_path(&path).await.is_err());
    }
}
