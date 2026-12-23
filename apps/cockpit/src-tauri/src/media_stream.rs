//! Streams media files the user opened to the `<video>` element, with seeking.
//!
//! It is HTTP on 127.0.0.1 and not a custom URI scheme, because WebKitGTK hands media to GStreamer,
//! which cannot read custom schemes. Only a random token, given out per opened file, reaches a file.

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, BufRead as _, BufReader, Read as _, Seek as _, SeekFrom, Write as _};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use crate::file_ops::mime_for_path;

/// The longest request head that is read.
const MAX_HEAD_BYTES: u64 = 16 * 1024;
const HEAD_TIMEOUT: Duration = Duration::from_secs(10);

type Tokens = Arc<Mutex<HashMap<String, PathBuf>>>;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The files that may be streamed. The server starts with the first one.
#[derive(Default)]
pub struct MediaRegistry {
    tokens: Tokens,
    port: Mutex<Option<u16>>,
}

impl MediaRegistry {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Allows `path` to be streamed and returns its URL.
    pub fn open(&self, path: PathBuf) -> Result<String, String> {
        let file = std::fs::canonicalize(&path)
            .map_err(|e| format!("Cannot access media file {}: {e}", path.display()))?;
        if !file.is_file() {
            return Err(format!("Not a regular file: {}", file.display()));
        }
        let port = self.port()?;
        let token = uuid::Uuid::new_v4().to_string();
        let url = format!("http://127.0.0.1:{port}/{token}");
        lock(&self.tokens).insert(token, file);
        Ok(url)
    }

    /// Ends the permission given by `open`. Returns true if there was one.
    pub fn revoke(&self, url: &str) -> bool {
        let token = url.rsplit('/').next().unwrap_or(url);
        lock(&self.tokens).remove(token).is_some()
    }

    /// Ends every permission: the window that asked for them is gone.
    pub fn clear(&self) {
        lock(&self.tokens).clear();
    }

    fn port(&self) -> Result<u16, String> {
        let mut port = lock(&self.port);
        if let Some(port) = *port {
            return Ok(port);
        }
        let start = || -> io::Result<u16> {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
            let port = listener.local_addr()?.port();
            let tokens = Arc::clone(&self.tokens);
            std::thread::Builder::new().name("media-server".into()).spawn(move || {
                for socket in listener.incoming().flatten() {
                    let tokens = Arc::clone(&tokens);
                    // The player hangs up when it has enough, which is not an error.
                    let _ = std::thread::Builder::new()
                        .name("media-stream".into())
                        .spawn(move || serve(&tokens, &socket));
                }
            })?;
            Ok(port)
        };
        let started = start().map_err(|e| format!("Could not start the media stream: {e}"))?;
        *port = Some(started);
        Ok(started)
    }
}

/// Answers one request and closes the connection.
fn serve(tokens: &Tokens, mut socket: &TcpStream) -> io::Result<()> {
    socket.set_read_timeout(Some(HEAD_TIMEOUT))?;
    let mut lines = BufReader::new(socket.take(MAX_HEAD_BYTES)).lines();
    let request = lines.next().transpose()?.unwrap_or_default();
    let mut range = None;
    for line in lines {
        let line = line?;
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':')
            && name.eq_ignore_ascii_case("range")
        {
            range = Some(value.trim().to_owned());
        }
    }

    let mut words = request.split(' ');
    let (method, target) = (words.next().unwrap_or_default(), words.next().unwrap_or_default());
    if method != "GET" && method != "HEAD" {
        return refuse(socket, "405 Method Not Allowed", "");
    }
    let path = lock(tokens).get(target.trim_start_matches('/')).cloned();
    let Some(path) = path else {
        return refuse(socket, "403 Forbidden", "");
    };
    let Ok(mut file) = File::open(&path) else {
        return refuse(socket, "404 Not Found", "");
    };
    let size = file.metadata()?.len();

    let (status, start, length, content_range) = match range {
        None => ("200 OK", 0, size, String::new()),
        Some(range) => match parse_byte_range(&range, size) {
            Some((start, end)) => (
                "206 Partial Content",
                start,
                end - start + 1,
                format!("Content-Range: bytes {start}-{end}/{size}\r\n"),
            ),
            None => {
                return refuse(socket, "416 Range Not Satisfiable", &format!("Content-Range: bytes */{size}\r\n"));
            }
        },
    };
    write!(
        socket,
        "HTTP/1.1 {status}\r\nContent-Type: {}\r\nContent-Length: {length}\r\n{content_range}\
         Accept-Ranges: bytes\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n",
        mime_for_path(&path),
    )?;
    if method == "GET" {
        file.seek(SeekFrom::Start(start))?;
        // Copied in small pieces, only as fast as the player reads.
        io::copy(&mut file.take(length), &mut socket)?;
    }
    Ok(())
}

fn refuse(mut socket: &TcpStream, status: &str, header: &str) -> io::Result<()> {
    write!(socket, "HTTP/1.1 {status}\r\n{header}Content-Length: 0\r\nConnection: close\r\n\r\n")
}

/// Parses `bytes=...` into the first and last byte to send. Only the first range is used.
fn parse_byte_range(header: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let first_range = header.strip_prefix("bytes=")?.split(',').next()?;
    let (start, end) = first_range.trim().split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.parse().ok()?;
        return (suffix > 0).then(|| (size.saturating_sub(suffix), last));
    }
    let start = start.parse().ok()?;
    let end = if end.is_empty() { last } else { end.parse::<u64>().ok()?.min(last) };
    (start <= end).then_some((start, end))
}
