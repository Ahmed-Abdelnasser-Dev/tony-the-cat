//! Safe file & folder operations, 25 MB capped binary reads, and spreadsheet parsing.

use std::ffi::OsStr;
use std::fs;
use std::io::Read as _;
use std::path::{Path, PathBuf};

use calamine::{Data, Reader as _, SheetType, open_workbook_auto};
use serde::Serialize;

/// Hard cap for `read_binary_file` (25 MiB).
pub const MAX_BINARY_FILE_BYTES: u64 = 26_214_400;

/// Default maximum rows of a sheet for `read_spreadsheet`.
pub const DEFAULT_SPREADSHEET_MAX_ROWS: usize = 2_000;
/// Columns of a sheet that `read_spreadsheet` sends; the table draws no more.
pub const MAX_SPREADSHEET_COLUMNS: usize = 200;

/// The names of all sheets, and the rows of one of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SpreadsheetData {
    pub sheets: Vec<String>,
    pub sheet: String,
    pub rows: Vec<Vec<String>>,
    pub total_rows: usize,
    pub total_columns: usize,
    /// Why this sheet has no rows.
    pub error: Option<String>,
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
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("flac") => "audio/flac",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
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

/// Copies one file, link or folder to `dst`, which must not exist. Links stay links.
fn copy_entry(src: &Path, dst: &Path) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Could not copy {}: {e}", src.display());
    let kind = fs::symlink_metadata(src).map_err(failed)?.file_type();
    if kind.is_symlink() {
        copy_link(src, dst).map_err(failed)
    } else if kind.is_dir() {
        fs::create_dir(dst).map_err(failed)?;
        for entry in fs::read_dir(src).map_err(failed)? {
            let entry = entry.map_err(failed)?;
            copy_entry(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else if kind.is_file() {
        fs::copy(src, dst).map(|_| ()).map_err(failed)
    } else {
        // Reading a pipe would wait forever.
        Err(format!("Could not copy {}: not a file or folder", src.display()))
    }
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

/// Copies to a new path, and takes back what was copied when it fails halfway.
fn copy_or_undo(src: &Path, target: &Path) -> Result<(), String> {
    copy_entry(src, target).inspect_err(|_| {
        let _ = remove_entry(target);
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

fn target_for(src: &Path, dest_dir: &Path) -> Result<PathBuf, String> {
    let name = src
        .file_name()
        .ok_or_else(|| format!("Invalid source path: {}", src.display()))?;
    Ok(unique_dest_path(dest_dir, name, is_real_dir(src)))
}

/// Recursively copies files and folders into `dest_dir` with automatic collision renaming.
pub fn copy_paths(sources: &[PathBuf], dest_dir: &Path) -> Result<Vec<String>, String> {
    validate_transfer_sources(sources, dest_dir)?;
    let mut created = Vec::with_capacity(sources.len());
    for src in sources {
        let target = target_for(src, dest_dir)?;
        copy_or_undo(src, &target)?;
        created.push(target.to_string_lossy().into_owned());
    }
    Ok(created)
}

/// Moves files and folders into `dest_dir` with automatic collision renaming and cross-device fallback.
/// What is already in `dest_dir` stays as it is.
pub fn move_paths(sources: &[PathBuf], dest_dir: &Path) -> Result<Vec<String>, String> {
    validate_transfer_sources(sources, dest_dir)?;
    let dest = fs::canonicalize(dest_dir).map_err(|e| e.to_string())?;
    let mut moved = Vec::with_capacity(sources.len());
    for src in sources {
        if src.parent().and_then(|p| fs::canonicalize(p).ok()).as_ref() == Some(&dest) {
            moved.push(src.to_string_lossy().into_owned());
            continue;
        }
        let target = target_for(src, dest_dir)?;
        match fs::rename(src, &target) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::CrossesDevices => {
                copy_or_undo(src, &target)?;
                remove_entry(src)
                    .map_err(|e| format!("Copied but could not remove {}: {e}", src.display()))?;
            }
            Err(e) => return Err(format!("Could not move {}: {e}", src.display())),
        }
        moved.push(target.to_string_lossy().into_owned());
    }
    Ok(moved)
}

/// Reads a binary file up to `min(max_bytes, 25 MB)`.
pub fn read_binary_file(path: &Path, max_bytes: Option<u64>) -> Result<Vec<u8>, String> {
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
    Ok(bytes)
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

/// Reads one sheet (the first without a name) of a spreadsheet (`.xlsx`, `.xls`, `.ods`, `.xlsb`)
/// up to 25 MB.
pub fn read_spreadsheet(
    path: &Path,
    sheet: Option<&str>,
    max_rows: usize,
) -> Result<SpreadsheetData, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err("Cannot read non-regular file".into());
    }
    if meta.len() > MAX_BINARY_FILE_BYTES {
        return Err(size_limit_error(MAX_BINARY_FILE_BYTES));
    }
    let mut workbook = open_workbook_auto(path).map_err(|e| e.to_string())?;
    let sheets = workbook.sheet_names();
    let mut data = SpreadsheetData {
        sheet: sheet.map(str::to_owned).or_else(|| sheets.first().cloned()).unwrap_or_default(),
        sheets,
        rows: Vec::new(),
        total_rows: 0,
        total_columns: 0,
        error: None,
    };
    if data.sheets.is_empty() {
        return Ok(data);
    }
    let is_chart = workbook
        .sheets_metadata()
        .iter()
        .any(|s| s.name == data.sheet && s.typ == SheetType::ChartSheet);
    if is_chart {
        data.error = Some("This sheet is a chart. Open the file in its app to see it.".into());
        return Ok(data);
    }
    let Ok(range) = workbook.worksheet_range(&data.sheet) else {
        data.error = Some("This sheet could not be read.".into());
        return Ok(data);
    };
    data.total_rows = range.height();
    data.total_columns = range.width();
    data.rows = range
        .rows()
        .take(max_rows)
        .map(|row| row.iter().take(MAX_SPREADSHEET_COLUMNS).map(cell_text).collect())
        .collect();
    Ok(data)
}
