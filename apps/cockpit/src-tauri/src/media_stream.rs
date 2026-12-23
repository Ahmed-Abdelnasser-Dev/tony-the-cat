//! Token-authorized `tonyfile://` media streaming with HTTP `Range` support.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::http::{Request, Response, StatusCode, header};

use crate::file_ops::mime_for_path;

/// Max chunk returned for open-ended `Range: bytes=start-` requests (4 MiB).
const OPEN_RANGE_CHUNK_BYTES: u64 = 4 * 1024 * 1024;

/// Thread-safe registry mapping random UUID tokens to authorized local file paths.
#[derive(Default)]
pub struct MediaRegistry {
    tokens: Mutex<HashMap<String, PathBuf>>,
}

impl MediaRegistry {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Authorizes `path` for streaming and returns its opaque UUID token.
    pub fn authorize(&self, path: PathBuf) -> Result<String, String> {
        let canonical = std::fs::canonicalize(&path)
            .map_err(|e| format!("Cannot access media file {}: {e}", path.display()))?;
        if !canonical.is_file() {
            return Err(format!("Not a regular file: {}", canonical.display()));
        }
        let token = uuid::Uuid::new_v4().to_string();
        let mut map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.insert(token.clone(), canonical);
        Ok(token)
    }

    /// Resolves an authorized token to its canonical file path.
    #[must_use]
    pub fn resolve(&self, token: &str) -> Option<PathBuf> {
        let map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.get(token).cloned()
    }

    /// Revokes an authorized token. Returns true if the token existed.
    pub fn revoke(&self, token: &str) -> bool {
        let mut map = self
            .tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        map.remove(token).is_some()
    }
}

fn plain_response(status: StatusCode, body: &[u8]) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body.to_vec())
        .expect("valid static response")
}

/// Parses an HTTP `Range: bytes=...` header into an inclusive `(start, end)` byte range.
fn parse_byte_range(header_val: &str, file_len: u64) -> Option<(u64, u64)> {
    if file_len == 0 {
        return None;
    }
    let spec = header_val.trim().strip_prefix("bytes=")?;
    // Only handle the first range if multiple are comma-separated.
    let first = spec.split(',').next()?.trim();
    let (start_str, end_str) = first.split_once('-')?;

    if start_str.is_empty() {
        // Suffix range: `bytes=-N`
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = file_len.saturating_sub(suffix);
        return Some((start, file_len - 1));
    }

    let start: u64 = start_str.trim().parse().ok()?;
    if start >= file_len {
        return None;
    }

    let end = if end_str.trim().is_empty() {
        // Open-ended range: cap chunk size so large video files stream incrementally.
        start
            .saturating_add(OPEN_RANGE_CHUNK_BYTES - 1)
            .min(file_len - 1)
    } else {
        let parsed: u64 = end_str.trim().parse().ok()?;
        parsed.min(file_len - 1)
    };

    if start > end {
        return None;
    }
    Some((start, end))
}

/// Handles a `tonyfile://localhost/<token>` protocol request with full `Range` support.
#[must_use]
pub fn handle_media_request(
    registry: &MediaRegistry,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let token = request.uri().path().trim_start_matches('/');
    let Some(path) = registry.resolve(token) else {
        return plain_response(StatusCode::FORBIDDEN, b"Forbidden");
    };

    let Ok(mut file) = File::open(&path) else {
        return plain_response(StatusCode::NOT_FOUND, b"Not Found");
    };
    let Ok(meta) = file.metadata() else {
        return plain_response(StatusCode::INTERNAL_SERVER_ERROR, b"Metadata error");
    };
    let file_len = meta.len();
    let mime = mime_for_path(&path);

    if let Some(range_val) = request
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
    {
        let Some((start, end)) = parse_byte_range(range_val, file_len) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{file_len}"))
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new())
                .expect("valid 416 response");
        };

        let len = (end - start + 1) as usize;
        if file.seek(SeekFrom::Start(start)).is_err() {
            return plain_response(StatusCode::INTERNAL_SERVER_ERROR, b"Seek error");
        }
        let mut buf = vec![0u8; len];
        if file.read_exact(&mut buf).is_err() {
            return plain_response(StatusCode::INTERNAL_SERVER_ERROR, b"Read error");
        }

        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{file_len}"))
            .header(header::CONTENT_LENGTH, buf.len().to_string())
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(buf)
            .expect("valid 206 response");
    }

    // No Range header: stream full file.
    let mut buf = Vec::with_capacity(usize::try_from(file_len).unwrap_or(0));
    if file.read_to_end(&mut buf).is_err() {
        return plain_response(StatusCode::INTERNAL_SERVER_ERROR, b"Read error");
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, buf.len().to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(buf)
        .expect("valid 200 response")
}
