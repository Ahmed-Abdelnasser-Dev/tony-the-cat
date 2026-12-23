//! Safe file & folder operations, 25 MB capped binary reads, and spreadsheet parsing.

use std::ffi::OsStr;
use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use calamine::{Data, Reader as _, open_workbook_auto};
use serde::{Deserialize, Serialize};

/// Hard cap for `read_binary_file` (25 MiB).
pub const MAX_BINARY_FILE_BYTES: u64 = 26_214_400;

/// Default maximum rows per sheet for `read_spreadsheet`.
pub const DEFAULT_SPREADSHEET_MAX_ROWS: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BinaryFileResult {
    pub data_b64: String,
    pub size_bytes: u64,
    pub mime_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SpreadsheetSheet {
    pub name: String,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SpreadsheetData {
    pub sheets: Vec<SpreadsheetSheet>,
}

/// Validates a single file or folder name (no path traversal, separators, or empty names).
pub fn validate_entry_name(name: &str) -> Result<&str, String> {
    if name.trim().is_empty() {
        return Err("Name cannot be empty".into());
    }
    if name == "." || name == ".." {
        return Err(format!("Invalid name: {name}"));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err("Name cannot contain path separators".into());
    }
    Ok(name)
}

/// Best-effort MIME type from a file extension.
#[must_use]
pub fn mime_for_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(OsStr::to_str)
        .map(str::to_ascii_lowercase);
    match ext.as_deref() {
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("mov") => "video/quicktime",
        Some("avi") => "video/x-msvideo",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("ogg" | "oga") => "audio/ogg",
        Some("flac") => "audio/flac",
        Some("m4a") => "audio/mp4",
        Some("pdf") => "application/pdf",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("ico") => "image/x-icon",
        Some("bmp") => "image/bmp",
        Some("avif") => "image/avif",
        Some("docx") => {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        }
        Some("xlsx") => {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        }
        Some("xls") => "application/vnd.ms-excel",
        Some("ods") => "application/vnd.oasis.opendocument.spreadsheet",
        Some("csv") => "text/csv",
        Some("json") => "application/json",
        Some("txt" | "md") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Creates a new empty file inside `dir`, rejecting invalid names and collisions.
pub fn create_file(dir: &Path, name: &str) -> Result<String, String> {
    let name = validate_entry_name(name)?;
    if !dir.is_dir() {
        return Err(format!("Parent directory does not exist: {}", dir.display()));
    }
    let target = dir.join(name);
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|e| format!("Could not create file: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Creates a new folder inside `dir`, rejecting invalid names and collisions.
pub fn create_dir(dir: &Path, name: &str) -> Result<String, String> {
    let name = validate_entry_name(name)?;
    if !dir.is_dir() {
        return Err(format!("Parent directory does not exist: {}", dir.display()));
    }
    let target = dir.join(name);
    if target.symlink_metadata().is_ok() {
        return Err(format!("Already exists: {}", target.display()));
    }
    fs::create_dir(&target).map_err(|e| format!("Could not create folder: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Renames a file or folder within its current parent directory.
pub fn rename_path(path: &Path, new_name: &str) -> Result<String, String> {
    let new_name = validate_entry_name(new_name)?;
    if path.symlink_metadata().is_err() {
        return Err(format!("Path does not exist: {}", path.display()));
    }
    let parent = path
        .parent()
        .ok_or_else(|| format!("Cannot rename root path: {}", path.display()))?;
    let target = parent.join(new_name);
    if target == path {
        return Ok(target.to_string_lossy().into_owned());
    }
    if target.symlink_metadata().is_ok() {
        return Err(format!("Target already exists: {}", target.display()));
    }
    fs::rename(path, &target).map_err(|e| format!("Could not rename: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Moves one or more paths to the OS trash/recycle bin.
pub fn trash_paths(paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Ok(());
    }
    trash::delete_all(paths).map_err(|e| format!("Could not move to trash: {e}"))
}

/// Generates a non-colliding destination path using `stem copy.ext`, `stem copy 2.ext`, etc.
fn unique_dest_path(dest_dir: &Path, file_name: &OsStr, is_dir: bool) -> PathBuf {
    let direct = dest_dir.join(file_name);
    if direct.symlink_metadata().is_err() {
        return direct;
    }
    let name_str = file_name.to_string_lossy();
    let (stem, ext_suffix) = if is_dir {
        (name_str.as_ref(), String::new())
    } else {
        let p = Path::new(name_str.as_ref());
        match (
            p.file_stem().and_then(OsStr::to_str),
            p.extension().and_then(OsStr::to_str),
        ) {
            (Some(s), Some(e)) => (s, format!(".{e}")),
            _ => (name_str.as_ref(), String::new()),
        }
    };

    let first = dest_dir.join(format!("{stem} copy{ext_suffix}"));
    if first.symlink_metadata().is_err() {
        return first;
    }
    let mut n: u64 = 2;
    loop {
        let candidate = dest_dir.join(format!("{stem} copy {n}{ext_suffix}"));
        if candidate.symlink_metadata().is_err() {
            return candidate;
        }
        n += 1;
    }
}

/// Returns true if `dest_dir` is `src` itself or a descendant of `src`.
fn is_self_or_descendant(src: &Path, dest_dir: &Path) -> Result<bool, String> {
    let canon_src = fs::canonicalize(src).map_err(|e| e.to_string())?;
    let canon_dest = fs::canonicalize(dest_dir).map_err(|e| e.to_string())?;
    Ok(canon_dest == canon_src || canon_dest.starts_with(&canon_src))
}

/// True for a real folder; a link to a folder is a link.
fn is_real_dir(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

/// Files are copied this much at a time, so a copy can be watched and stopped inside one file.
const CHUNK_BYTES: u64 = 1 << 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobKind {
    Copy,
    Move,
    Trash,
}

/// Why a transfer ended early.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Stop {
    Cancelled,
    Failed(String),
}

/// What [`run`] tells while it works.
pub trait Watch {
    fn cancelled(&self) -> bool {
        false
    }
    /// Bytes that will have to be copied, counted before the copying starts.
    fn found(&mut self, _bytes: u64) {}
    /// The file or item being worked on.
    fn copying(&mut self, _path: &Path) {}
    fn copied(&mut self, _bytes: u64) {}
    /// A new or moved path is complete.
    fn landed(&mut self, _path: &Path) {}
    /// One source is finished.
    fn item_done(&mut self) {}
}

fn check(watch: &dyn Watch) -> Result<(), Stop> {
    if watch.cancelled() { Err(Stop::Cancelled) } else { Ok(()) }
}

/// A new folder only its owner can look into.
fn private_dir(path: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt as _;
        fs::DirBuilder::new().mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    fs::create_dir(path)
}

/// A new file only its owner can read.
fn private_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(path)
}

/// Writes a folder's entries to the disk. Windows cannot open a folder as a file.
fn sync_folder(dir: &Path) -> std::io::Result<()> {
    if cfg!(unix) { fs::File::open(dir)?.sync_all() } else { Ok(()) }
}

/// Copies one file, link or folder to `dst`, which must not exist. Links stay links. What is
/// being written is private until it gets the source's mode. With `sync`, it is on the disk
/// when this returns.
fn copy_entry(src: &Path, dst: &Path, sync: bool, watch: &mut dyn Watch) -> Result<(), Stop> {
    let failed = |e: std::io::Error| Stop::Failed(format!("Could not copy {}: {e}", src.display()));
    check(watch)?;
    let meta = fs::symlink_metadata(src).map_err(failed)?;
    let kind = meta.file_type();
    if kind.is_symlink() {
        copy_link(src, dst).map_err(failed)
    } else if kind.is_dir() {
        private_dir(dst).map_err(failed)?;
        for entry in fs::read_dir(src).map_err(failed)? {
            let entry = entry.map_err(failed)?;
            copy_entry(&entry.path(), &dst.join(entry.file_name()), sync, watch)?;
        }
        if sync {
            sync_folder(dst).map_err(failed)?;
        }
        // Last, since a new entry changes the time and a read-only folder takes none.
        keep_folder_meta(dst, &meta).map_err(failed)
    } else if kind.is_file() {
        watch.copying(src);
        let mut from = fs::File::open(src).map_err(failed)?;
        let mut to = private_file(dst).map_err(failed)?;
        loop {
            check(watch)?;
            // Between two files this stays in the kernel.
            let n = std::io::copy(&mut (&mut from).take(CHUNK_BYTES), &mut to).map_err(failed)?;
            if n == 0 {
                break;
            }
            watch.copied(n);
        }
        let meta = from.metadata().map_err(failed)?;
        to.set_modified(meta.modified().map_err(failed)?).map_err(failed)?;
        to.set_permissions(meta.permissions()).map_err(failed)?;
        if sync {
            to.sync_all().map_err(failed)?;
        }
        Ok(())
    } else {
        // Reading a pipe would wait forever.
        Err(Stop::Failed(format!("Could not copy {}: not a file or folder", src.display())))
    }
}

#[cfg(unix)]
fn keep_folder_meta(dir: &Path, meta: &fs::Metadata) -> std::io::Result<()> {
    fs::File::open(dir)?.set_modified(meta.modified()?)?;
    fs::set_permissions(dir, meta.permissions())
}

/// Windows cannot open a folder as a file, so its time is not kept.
#[cfg(not(unix))]
fn keep_folder_meta(dir: &Path, meta: &fs::Metadata) -> std::io::Result<()> {
    fs::set_permissions(dir, meta.permissions())
}

#[cfg(unix)]
fn copy_link(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(src)?, dst)
}

#[cfg(windows)]
fn copy_link(src: &Path, dst: &Path) -> std::io::Result<()> {
    let target = fs::read_link(src)?;
    if src.is_dir() {
        std::os::windows::fs::symlink_dir(target, dst)
    } else {
        std::os::windows::fs::symlink_file(target, dst)
    }
}

fn remove_entry(path: &Path) -> std::io::Result<()> {
    if is_real_dir(path) { fs::remove_dir_all(path) } else { fs::remove_file(path) }
}

/// Lets the owner write everything under `path` again.
fn unlock(path: &Path) {
    let Ok(meta) = fs::symlink_metadata(path) else { return };
    if meta.is_symlink() {
        return;
    }
    let mut permissions = meta.permissions();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        permissions.set_mode(permissions.mode() | 0o700);
    }
    #[cfg(not(unix))]
    permissions.set_readonly(false);
    let _ = fs::set_permissions(path, permissions);
    if meta.is_dir() {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            unlock(&entry.path());
        }
    }
}

/// Takes back an unfinished copy. It may hold read-only files or folders already.
fn discard(path: &Path) {
    if remove_entry(path).is_err() {
        unlock(path);
        let _ = remove_entry(path);
    }
}

/// The hidden name an item is built under, so that quitting never leaves half of it as itself.
fn temp_path(dest_dir: &Path, name: &OsStr, tag: &str) -> PathBuf {
    // A name may be 255 bytes; what is cut off here only tells a leftover apart.
    let mut short = name.to_string_lossy().into_owned();
    while short.len() > 180 {
        short.pop();
    }
    dest_dir.join(format!(".{short}.tony-{tag}.tmp"))
}

/// Renames `from` to `to`, which must not exist: `AlreadyExists` when it does.
#[cfg(target_os = "linux")]
fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::unix::ffi::OsStrExt as _;
    let c = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes());
    let (old, new) = (c(from)?, c(to)?);
    // SAFETY: both are NUL-terminated and live through the call.
    let done = unsafe {
        libc::renameat2(libc::AT_FDCWD, old.as_ptr(), libc::AT_FDCWD, new.as_ptr(), libc::RENAME_NOREPLACE)
    };
    if done == 0 {
        return Ok(());
    }
    let error = std::io::Error::last_os_error();
    match error.raw_os_error() {
        // A filesystem that cannot promise it.
        Some(libc::EINVAL | libc::ENOSYS | libc::EOPNOTSUPP) => fs::rename(from, to),
        _ => Err(error),
    }
}

/// An absolute Windows path in the form that may be longer than 260 characters. It must be
/// normalized already, since nothing in this form is.
#[cfg(any(windows, test))]
fn extended_length(path: &[u16]) -> Vec<u16> {
    let wide = |text: &str| text.encode_utf16().collect::<Vec<u16>>();
    let starts = |text: &str| path.starts_with(&wide(text));
    let (prefix, rest) = if starts(r"\\?\") || starts(r"\\.\") {
        ("", path)
    } else if starts(r"\\") {
        (r"\\?\UNC\", &path[2..])
    } else if path.get(1) == Some(&u16::from(b':')) {
        (r"\\?\", path)
    } else {
        ("", path)
    };
    let mut out = wide(prefix);
    out.extend_from_slice(rest);
    out
}

#[cfg(windows)]
fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt as _;
    use windows::Win32::Storage::FileSystem::{MOVE_FILE_FLAGS, MoveFileExW};
    use windows::core::PCWSTR;
    // std does this for its own calls; a direct one has to do it itself.
    let wide = |path: &Path| -> std::io::Result<Vec<u16>> {
        let full: Vec<u16> = std::path::absolute(path)?.as_os_str().encode_wide().collect();
        Ok(extended_length(&full).into_iter().chain([0]).collect())
    };
    let (old, new) = (wide(from)?, wide(to)?);
    // Without flags it neither replaces nor copies to another disk.
    // SAFETY: both are NUL-terminated and live through the call.
    unsafe { MoveFileExW(PCWSTR(old.as_ptr()), PCWSTR(new.as_ptr()), MOVE_FILE_FLAGS(0)) }
        .map_err(|e| std::io::Error::from_raw_os_error(e.code().0 & 0xFFFF))
}

#[cfg(not(any(target_os = "linux", windows)))]
fn rename_new(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::rename(from, to)
}

/// Renames `from` to the first of the names `free` offers that is still free.
fn rename_to_free(from: &Path, mut free: impl FnMut() -> PathBuf) -> std::io::Result<PathBuf> {
    loop {
        let target = free();
        match rename_new(from, &target) {
            Ok(()) => return Ok(target),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
}

/// Renames `from` to a free name for `name` in `dest_dir`.
fn place(from: &Path, dest_dir: &Path, name: &OsStr, is_dir: bool) -> std::io::Result<PathBuf> {
    rename_to_free(from, || unique_dest_path(dest_dir, name, is_dir))
}

/// Takes back the temporary copy when dropped, so that a panic does not leave it either. A
/// finished one is gone from this name by then.
struct Unfinished<'a>(&'a Path);

impl Drop for Unfinished<'_> {
    fn drop(&mut self) {
        discard(self.0);
    }
}

/// Copies `src` into `dest_dir`, or leaves nothing of it there.
fn copy_into(
    src: &Path,
    dest_dir: &Path,
    tag: &str,
    sync: bool,
    watch: &mut dyn Watch,
) -> Result<PathBuf, Stop> {
    let name = file_name(src)?;
    let temp = temp_path(dest_dir, name, tag);
    let _unfinished = Unfinished(&temp);
    copy_entry(src, &temp, sync, watch).and_then(|()| {
        place(&temp, dest_dir, name, is_real_dir(src))
            .map_err(|e| Stop::Failed(format!("Could not copy {}: {e}", src.display())))
    })
}

fn validate_transfer_sources(sources: &[PathBuf], dest_dir: &Path) -> Result<(), String> {
    if !dest_dir.is_dir() {
        return Err(format!("Destination is not a directory: {}", dest_dir.display()));
    }
    for src in sources {
        fs::symlink_metadata(src)
            .map_err(|_| format!("Source does not exist: {}", src.display()))?;
        if is_real_dir(src) && is_self_or_descendant(src, dest_dir)? {
            return Err(format!(
                "Cannot copy or move a directory into itself or a descendant: {}",
                src.display()
            ));
        }
    }
    Ok(())
}

fn file_name(src: &Path) -> Result<&OsStr, Stop> {
    src.file_name()
        .ok_or_else(|| Stop::Failed(format!("Invalid source path: {}", src.display())))
}

/// Reports the bytes of the files under `path`. What cannot be read is left to the copy to report.
fn count(path: &Path, watch: &mut dyn Watch) -> Result<(), Stop> {
    check(watch)?;
    let Ok(meta) = fs::symlink_metadata(path) else { return Ok(()) };
    if meta.is_file() {
        watch.found(meta.len());
    } else if meta.is_dir() {
        for entry in fs::read_dir(path).into_iter().flatten().flatten() {
            count(&entry.path(), watch)?;
        }
    }
    Ok(())
}

/// Whether moving `src` into `dest_dir` is more than a rename.
#[cfg(unix)]
fn other_disk(src: &Path, dest_dir: &Path) -> bool {
    use std::os::unix::fs::MetadataExt as _;
    let dev = |meta: std::io::Result<fs::Metadata>| meta.ok().map(|m| m.dev());
    dev(fs::symlink_metadata(src)) != dev(fs::metadata(dest_dir))
}

#[cfg(windows)]
fn other_disk(src: &Path, dest_dir: &Path) -> bool {
    let disk = |path: Option<&Path>| {
        let path = fs::canonicalize(path?).ok()?;
        Some(path.components().next()?.as_os_str().to_owned())
    };
    disk(src.parent()) != disk(Some(dest_dir))
}

/// Copies, moves or trashes `sources`, one after the other. Copies and moves go into `dest_dir`
/// with automatic collision renaming; what is already there stays as it is. Stops at the first
/// failure or cancel: the item in progress is taken back, the finished ones stay.
/// `tag` must be new for every call, it names the temporary copies.
pub fn run(
    kind: JobKind,
    sources: &[PathBuf],
    dest_dir: Option<&Path>,
    tag: &str,
    watch: &mut dyn Watch,
) -> Result<(), Stop> {
    if kind == JobKind::Trash {
        for src in sources {
            check(watch)?;
            watch.copying(src);
            trash_paths(std::slice::from_ref(src))
                .map_err(|e| Stop::Failed(format!("{}: {e}", src.display())))?;
            watch.item_done();
        }
        return Ok(());
    }

    let dest_dir = dest_dir.ok_or_else(|| Stop::Failed("No destination folder".into()))?;
    validate_transfer_sources(sources, dest_dir).map_err(Stop::Failed)?;
    let dest = fs::canonicalize(dest_dir).map_err(|e| Stop::Failed(e.to_string()))?;
    let stays = |src: &Path| {
        kind == JobKind::Move
            && src.parent().and_then(|p| fs::canonicalize(p).ok()).as_ref() == Some(&dest)
    };
    let counted: Vec<bool> = sources
        .iter()
        .map(|src| kind == JobKind::Copy || (!stays(src) && other_disk(src, dest_dir)))
        .collect();
    for (src, _) in sources.iter().zip(&counted).filter(|(_, counted)| **counted) {
        count(src, watch)?;
    }

    for (src, counted) in sources.iter().zip(counted) {
        check(watch)?;
        watch.copying(src);
        if kind == JobKind::Copy {
            let target = copy_into(src, dest_dir, tag, false, watch)?;
            watch.landed(&target);
        } else if stays(src) {
            watch.landed(src);
        } else {
            match place(src, dest_dir, file_name(src)?, is_real_dir(src)) {
                Ok(target) => watch.landed(&target),
                Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => {
                    // Two mounts of one disk look alike until the rename fails.
                    if !counted {
                        count(src, watch)?;
                    }
                    // The original goes only when the copy would survive a power cut.
                    let target = copy_into(src, dest_dir, tag, true, watch)?;
                    watch.landed(&target);
                    sync_folder(dest_dir)
                        .and_then(|()| remove_entry(src))
                        .map_err(|e| {
                            Stop::Failed(format!(
                                "Copied but could not remove all of {}: {e}. The full copy is at {}",
                                src.display(),
                                target.display()
                            ))
                        })?;
                }
                Err(e) => {
                    return Err(Stop::Failed(format!("Could not move {}: {e}", src.display())));
                }
            }
        }
        watch.item_done();
    }
    Ok(())
}

/// Reads a binary file up to `min(max_bytes, 25 MB)` and returns base64 data + MIME hint.
pub fn read_binary_file(path: &Path, max_bytes: Option<u64>) -> Result<BinaryFileResult, String> {
    let limit = max_bytes
        .unwrap_or(MAX_BINARY_FILE_BYTES)
        .min(MAX_BINARY_FILE_BYTES);
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Cannot read non-regular file".into());
    }
    if meta.len() > limit {
        return Err(size_limit_error(limit));
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(limit + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err(size_limit_error(limit));
    }
    Ok(BinaryFileResult {
        size_bytes: bytes.len() as u64,
        data_b64: BASE64.encode(&bytes),
        mime_hint: mime_for_path(path).to_string(),
    })
}

fn size_limit_error(limit: u64) -> String {
    if limit == MAX_BINARY_FILE_BYTES {
        "File exceeds 25 MB limit".into()
    } else {
        format!("File exceeds {limit} byte limit")
    }
}

/// The text of a cell. Dates are stored as a number of days, which nobody can read.
#[must_use]
pub fn cell_text(cell: &Data) -> String {
    let Data::DateTime(at) = cell else {
        return cell.to_string();
    };
    if at.is_duration() {
        let seconds = (at.as_f64().abs() * 86_400.0).round() as u64;
        let sign = if at.as_f64() < 0.0 { "-" } else { "" };
        return format!("{sign}{:02}:{:02}:{:02}", seconds / 3600, seconds / 60 % 60, seconds % 60);
    }
    let (year, month, day, hour, minute, second, _) = at.to_ymd_hms_milli();
    let date = format!("{year:04}-{month:02}-{day:02}");
    let time = format!("{hour:02}:{minute:02}:{second:02}");
    if at.as_f64() < 1.0 {
        time
    } else if at.as_f64().fract() == 0.0 {
        date
    } else {
        format!("{date} {time}")
    }
}

/// Reads a spreadsheet (`.xlsx`, `.xls`, `.ods`, `.xlsb`) using `calamine`.
pub fn read_spreadsheet(path: &Path, max_rows: Option<usize>) -> Result<SpreadsheetData, String> {
    let cap = max_rows.unwrap_or(DEFAULT_SPREADSHEET_MAX_ROWS);
    let mut workbook = open_workbook_auto(path).map_err(|e| e.to_string())?;
    let sheet_names = workbook.sheet_names();
    let mut sheets = Vec::with_capacity(sheet_names.len());
    for name in sheet_names {
        let range = workbook
            .worksheet_range(&name)
            .map_err(|e| e.to_string())?;
        let total_rows = range.height();
        let truncated = total_rows > cap;
        let rows: Vec<Vec<String>> = range
            .rows()
            .take(cap)
            .map(|row| {
                row.iter()
                    .map(cell_text)
                    .collect()
            })
            .collect();
        sheets.push(SpreadsheetSheet {
            name,
            rows,
            total_rows,
            truncated,
        });
    }
    Ok(SpreadsheetData { sheets })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_panic_in_the_middle_of_a_copy_leaves_no_part_of_it() {
        struct Panics;
        impl Watch for Panics {
            fn copied(&mut self, _bytes: u64) {
                panic!("boom");
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let (file, dest) = (dir.path().join("file"), dir.path().join("dest"));
        fs::write(&file, "something").unwrap();
        fs::create_dir(&dest).unwrap();

        let ended = std::panic::catch_unwind(|| {
            run(JobKind::Copy, std::slice::from_ref(&file), Some(&dest), "t", &mut Panics)
        });

        assert!(ended.is_err());
        assert_eq!(fs::read_dir(&dest).unwrap().count(), 0);
    }

    #[test]
    fn long_windows_paths_take_the_extended_form() {
        for (plain, extended) in [
            (r"C:\dir\file", r"\\?\C:\dir\file"),
            (r"\\server\share\file", r"\\?\UNC\server\share\file"),
            (r"\\?\C:\dir", r"\\?\C:\dir"),
            (r"\\.\pipe\x", r"\\.\pipe\x"),
            (r"dir\file", r"dir\file"),
        ] {
            let wide: Vec<u16> = plain.encode_utf16().collect();
            assert_eq!(String::from_utf16(&extended_length(&wide)).unwrap(), extended, "{plain}");
        }
    }

    #[test]
    fn a_rename_never_replaces_what_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let (from, taken, folder) = (dir.path().join("a"), dir.path().join("b"), dir.path().join("empty"));
        fs::write(&from, "new").unwrap();
        fs::write(&taken, "old").unwrap();
        fs::create_dir(&folder).unwrap();
        for target in [&taken, &folder] {
            let refused = rename_new(&from, target).unwrap_err();
            assert_eq!(refused.kind(), std::io::ErrorKind::AlreadyExists, "{target:?}");
        }
        assert_eq!(fs::read_to_string(&taken).unwrap(), "old");
        assert!(from.exists() && folder.is_dir());
    }

    #[test]
    fn a_name_taken_in_between_gives_the_next_free_one() {
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("from");
        fs::write(&from, "new").unwrap();
        fs::write(dir.path().join("first"), "someone else").unwrap();
        // The first name was free when it was chosen, and is not any more.
        let mut names = ["first", "second"].into_iter().map(|n| dir.path().join(n));
        let target = rename_to_free(&from, || names.next().unwrap()).unwrap();
        assert_eq!(target, dir.path().join("second"));
        assert_eq!(fs::read_to_string(dir.path().join("first")).unwrap(), "someone else");
    }
}
