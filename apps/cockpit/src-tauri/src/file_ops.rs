//! Safe file & folder operations, 25 MB capped binary reads, and spreadsheet parsing.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io::{BufReader, Read as _};
use std::path::{Path, PathBuf};

use calamine::{
    Cell, Data, DataRef, Ods, Range, Reader, SheetType, Xls, XlsError, XlsOptions, Xlsb, Xlsx,
    XlsxError, open_workbook,
};
use quick_xml::events::{BytesStart, Event};
use quick_xml::name::QName;
use serde::Serialize;

/// Hard cap for `read_binary_file` (25 MiB).
pub const MAX_BINARY_FILE_BYTES: u64 = 26_214_400;

/// Default maximum rows of a sheet for `read_spreadsheet`.
pub const DEFAULT_SPREADSHEET_MAX_ROWS: usize = 2_000;
/// Columns of a sheet that `read_spreadsheet` sends; the table draws no more.
pub const MAX_SPREADSHEET_COLUMNS: usize = 200;
/// Cells an `.xls` or `.ods` may unfold to: calamine holds all its sheets as full rectangles.
const MAX_UNFOLDED_CELLS: usize = 5_000_000;
/// Bytes of text that the cells of an `.ods` may unfold to, for the same reason.
const MAX_UNFOLDED_TEXT: u64 = 50 * 1024 * 1024;
/// A longer cell is cut. Once a sheet has this much text, later cells are cut to what a column
/// shows, so that one long string in every cell stays small.
const MAX_CELL_CHARS: usize = 10_000;
const FULL_TEXT_BYTES: usize = 10 * 1024 * 1024;
const SHORT_CELL_CHARS: usize = 40;
const UNREADABLE: &str = "This workbook could not be read.";
const TOO_LARGE: &str = "This workbook is too large to preview.";
/// The size of a sheet, as office apps have it.
const SHEET_ROWS: u64 = 1_048_576;
const SHEET_COLUMNS: u64 = 16_384;
/// The spaces calamine writes for one cell of an `.ods`, at most.
const MAX_CELL_SPACES: u64 = 32_767;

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
    let extension = path.extension().and_then(OsStr::to_str).map(str::to_ascii_lowercase);
    match extension.as_deref() {
        // These two are read cell by cell: a few cells far apart would be gigabytes as a rectangle.
        Some("xlsx" | "xlsm" | "xlam") => {
            let mut book: Xlsx<_> = open_workbook(path).map_err(|e: XlsxError| e.to_string())?;
            Ok(read_sheet(&mut book, sheet, |book, name| {
                match book.worksheet_cells_reader(name) {
                    Ok(mut cells) => used_cells(max_rows, || cells.next_cell()).ok(),
                    Err(XlsxError::NotAWorksheet(_)) => Some(SheetCells::default()),
                    Err(_) => None,
                }
            }))
        }
        Some("xlsb") => {
            let mut book: Xlsb<_> =
                open_workbook(path).map_err(|e: calamine::XlsbError| e.to_string())?;
            Ok(read_sheet(&mut book, sheet, |book, name| {
                let mut cells = book.worksheet_cells_reader(name).ok()?;
                used_cells(max_rows, || cells.next_cell()).ok()
            }))
        }
        Some("xls" | "xla") => {
            let file = BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?);
            let mut options = XlsOptions::default();
            options.max_cells = MAX_UNFOLDED_CELLS;
            let mut book = Xls::new_with_options(file, options).map_err(|e| match e {
                XlsError::CellLimitExceeded { .. } => TOO_LARGE.to_string(),
                e => e.to_string(),
            })?;
            Ok(read_sheet(&mut book, sheet, |book, name| {
                book.worksheet_range(name).ok().map(|range| range_cells(&range, max_rows))
            }))
        }
        Some("ods") => {
            check_ods_size(path)?;
            let mut book: Ods<_> =
                open_workbook(path).map_err(|e: calamine::OdsError| e.to_string())?;
            Ok(read_sheet(&mut book, sheet, |book, name| {
                book.worksheet_range(name).ok().map(|range| range_cells(&range, max_rows))
            }))
        }
        _ => Err("Not a spreadsheet".into()),
    }
}

/// What is shown of one sheet. Rows, columns and totals count from its first used cell.
#[derive(Default)]
struct SheetCells {
    rows: Vec<Vec<String>>,
    total_rows: usize,
    total_columns: usize,
}

/// The sheet names, and what `read` finds in the chosen sheet.
fn read_sheet<R: Reader<BufReader<fs::File>>>(
    book: &mut R,
    sheet: Option<&str>,
    read: impl FnOnce(&mut R, &str) -> Option<SheetCells>,
) -> SpreadsheetData {
    let sheets = book.sheet_names();
    let mut data = SpreadsheetData {
        sheet: sheet.map(str::to_owned).or_else(|| sheets.first().cloned()).unwrap_or_default(),
        sheets,
        rows: Vec::new(),
        total_rows: 0,
        total_columns: 0,
        error: None,
    };
    if data.sheets.is_empty() {
        return data;
    }
    let is_chart = book
        .sheets_metadata()
        .iter()
        .any(|s| s.name == data.sheet && s.typ == SheetType::ChartSheet);
    if is_chart {
        data.error = Some("This sheet is a chart. Open the file in its app to see it.".into());
    } else if let Some(cells) = read(book, &data.sheet) {
        data.rows = cells.rows;
        data.total_rows = cells.total_rows;
        data.total_columns = cells.total_columns;
    } else {
        data.error = Some("This sheet could not be read.".into());
    }
    data
}

/// Copies the text of cells that are sent, cutting the long ones.
#[derive(Default)]
struct Clip {
    bytes: usize,
}

impl Clip {
    fn text(&mut self, text: &str) -> String {
        let most = if self.bytes < FULL_TEXT_BYTES { MAX_CELL_CHARS } else { SHORT_CELL_CHARS };
        // The last character that fits gives way to "…" when there are more after it.
        let cut = (text.len() > most)
            .then(|| text.char_indices().nth(most - 1))
            .flatten()
            .filter(|&(at, last)| at + last.len_utf8() < text.len());
        let out = match cut {
            Some((at, _)) => format!("{}…", &text[..at]),
            None => text.to_owned(),
        };
        self.bytes += out.len();
        out
    }
}

fn range_cells(range: &Range<Data>, max_rows: usize) -> SheetCells {
    let mut clip = Clip::default();
    SheetCells {
        rows: range
            .rows()
            .take(max_rows)
            .map(|row| {
                row.iter()
                    .take(MAX_SPREADSHEET_COLUMNS)
                    .map(|cell| match cell {
                        Data::String(text) => clip.text(text),
                        other => clip.text(&cell_text(other)),
                    })
                    .collect()
            })
            .collect(),
        total_rows: range.height(),
        total_columns: range.width(),
    }
}

/// Reads a sheet cell by cell, keeping only what is shown.
fn used_cells<'a, E>(
    max_rows: usize,
    mut next: impl FnMut() -> Result<Option<Cell<DataRef<'a>>>, E>,
) -> Result<SheetCells, E> {
    let inside = |(row, column): (u32, u32), first: (u32, u32)| {
        ((row - first.0) as usize) < max_rows
            && ((column - first.1) as usize) < MAX_SPREADSHEET_COLUMNS
    };
    let mut kept = HashMap::new();
    let mut clip = Clip::default();
    let (mut first, mut last) = ((u32::MAX, u32::MAX), (0, 0));
    while let Some(cell) = next()? {
        if *cell.get_value() == DataRef::Empty {
            continue;
        }
        let at = cell.get_position();
        first = (first.0.min(at.0), first.1.min(at.1));
        last = (last.0.max(at.0), last.1.max(at.1));
        // The first row and column only move back, so what is outside now stays outside.
        if inside(at, first) {
            let text = match cell.get_value() {
                DataRef::SharedString(text) => clip.text(text),
                DataRef::String(text) => clip.text(text),
                other => clip.text(&cell_text(&Data::from(other.clone()))),
            };
            kept.insert(at, text);
            if kept.len() > max_rows.saturating_mul(2 * MAX_SPREADSHEET_COLUMNS) {
                kept.retain(|&at, _| inside(at, first));
            }
        }
    }
    if first.0 == u32::MAX {
        return Ok(SheetCells::default());
    }
    let total_rows = (last.0 - first.0) as usize + 1;
    let total_columns = (last.1 - first.1) as usize + 1;
    let mut rows =
        vec![vec![String::new(); total_columns.min(MAX_SPREADSHEET_COLUMNS)]; total_rows.min(max_rows)];
    for (at, text) in kept {
        if inside(at, first) {
            rows[(at.0 - first.0) as usize][(at.1 - first.1) as usize] = text;
        }
    }
    Ok(SheetCells { rows, total_rows, total_columns })
}

type Xml<R> = quick_xml::Reader<BufReader<R>>;

/// The attributes of an element, raw, split as calamine splits them.
fn attributes<'a>(element: &'a BytesStart) -> Result<Vec<(&'a str, &'a str)>, String> {
    let mut rest = element.attributes_raw().trim_ascii_start();
    let mut found = Vec::new();
    while !rest.is_empty() {
        let (key, value) = rest.split_once('=').ok_or(UNREADABLE)?;
        let value = value.trim_ascii_start();
        let quote = value.chars().next().filter(|&c| c == '"' || c == '\'').ok_or(UNREADABLE)?;
        let value = &value[1..];
        let (value, after) = value.split_once(quote).unwrap_or((value, ""));
        found.push((key.trim_ascii_end(), value));
        rest = after.trim_ascii_start();
    }
    Ok(found)
}

/// A repeat or space count: absent is one, and what calamine cannot parse is refused.
fn count(element: &BytesStart, name: &str) -> Result<u64, String> {
    let Some(&(_, raw)) = attributes(element)?.iter().find(|(key, _)| *key == name) else {
        return Ok(1);
    };
    let value = quick_xml::escape::unescape(raw).map_err(|_| UNREADABLE)?;
    value.parse().map_err(|_| UNREADABLE.to_string())
}

fn next_event<'b, R: std::io::Read>(
    xml: &mut Xml<R>,
    buf: &'b mut Vec<u8>,
) -> Result<Event<'b>, String> {
    buf.clear();
    match xml.read_event_into(buf) {
        Ok(Event::Eof) | Err(_) => Err(UNREADABLE.into()),
        Ok(event) => Ok(event),
    }
}

fn is_cell(name: QName) -> bool {
    matches!(name.as_ref(), "table:table-cell" | "table:covered-table-cell")
}

/// The sheets of an `.ods` seen so far, as calamine will hold them.
#[derive(Default)]
struct Unfolded {
    cells_before: u64,
    text: u64,
    /// Of the sheet at hand: its used rows and columns (start, end) and the cells as written.
    rows: Option<(u64, u64)>,
    columns: Option<(u64, u64)>,
    written: u64,
}

impl Unfolded {
    fn cells(&self) -> u64 {
        let area = self.rows.zip(self.columns).map_or(0, |((top, bottom), (left, right))| {
            (bottom - top) * (right - left)
        });
        area.max(self.written)
    }

    fn row(&mut self, row: u64, repeats: u64, width: u64) -> Result<(), String> {
        let top = self.rows.map_or(row, |(top, _)| top);
        self.rows = Some((top, (row + repeats.max(1)).min(SHEET_ROWS)));
        self.written += width;
        if self.cells_before + self.cells() > MAX_UNFOLDED_CELLS as u64 {
            return Err(TOO_LARGE.into());
        }
        Ok(())
    }

    fn add_text(&mut self, bytes: u64) -> Result<(), String> {
        self.text = self.text.saturating_add(bytes);
        if self.text > MAX_UNFOLDED_TEXT {
            return Err(TOO_LARGE.into());
        }
        Ok(())
    }
}

/// calamine unfolds every sheet of an `.ods` as it opens it, and repeated rows and columns make a
/// small file huge. Reads the XML the way calamine 0.40's `ods.rs` does and counts the cells and
/// text it would hold, without keeping them. Where in doubt a cell counts as used.
fn check_ods_size(path: &Path) -> Result<(), String> {
    let file = BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?);
    let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let content = zip.by_name("content.xml").map_err(|e| e.to_string())?;
    let mut xml = quick_xml::Reader::from_reader(BufReader::new(content));
    let config = xml.config_mut();
    config.check_end_names = false;
    config.check_comments = false;
    config.expand_empty_elements = true;

    let mut sheets = Unfolded::default();
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match xml.read_event_into(&mut buf).map_err(|_| UNREADABLE)? {
            Event::Start(element)
                if element.name().as_ref() == "table:table"
                    && attributes(&element)?.iter().any(|(key, _)| *key == "table:name") =>
            {
                check_table(&mut xml, &mut sheets)?;
                sheets.cells_before += sheets.cells();
                (sheets.rows, sheets.columns, sheets.written) = (None, None, 0);
            }
            Event::Eof => return Ok(()),
            _ => {}
        }
    }
}

fn check_table<R: std::io::Read>(xml: &mut Xml<R>, sheets: &mut Unfolded) -> Result<(), String> {
    let mut buf = Vec::new();
    let mut row = 0;
    loop {
        let repeats = match next_event(xml, &mut buf)? {
            Event::Start(element) if element.name().as_ref() == "table:table-row" => {
                count(&element, "table:number-rows-repeated")?.min(SHEET_ROWS - row)
            }
            Event::End(element) if element.name().as_ref() == "table:table" => return Ok(()),
            _ => continue,
        };
        check_row(xml, sheets, row, repeats)?;
        row += repeats;
    }
}

fn check_row<R: std::io::Read>(
    xml: &mut Xml<R>,
    sheets: &mut Unfolded,
    row: u64,
    row_repeats: u64,
) -> Result<(), String> {
    let mut buf = Vec::new();
    let mut inner = Vec::new();
    let (mut column, mut width) = (0, 0);
    loop {
        let element = match next_event(xml, &mut buf)? {
            Event::Start(element) if is_cell(element.name()) => element,
            Event::End(element) if element.name().as_ref() == "table:table-row" => break,
            Event::Text(text) if text.bytes().all(|b| b" \t\r\n".contains(&b)) => continue,
            _ => return Err(UNREADABLE.into()),
        };
        let repeats = count(&element, "table:number-columns-repeated")?
            .min(SHEET_COLUMNS - column);
        // As `get_datatype`: the first value attribute wins, and only without one is the text of
        // a "string" cell (or of an error cell with an empty string) read from its content.
        let mut value: Option<(&str, &str)> = None;
        let (mut is_string, mut is_error, mut used, mut bytes) = (false, false, false, 0);
        for (key, raw) in attributes(&element)? {
            match key {
                "office:value" | "office:string-value" | "office:date-value"
                | "office:time-value" | "office:boolean-value" => {
                    value = value.or(Some((key, raw)));
                    used = true;
                    bytes += raw.len() as u64;
                }
                "office:value-type" => {
                    is_string = if value.is_none() { raw == "string" } else { is_string };
                    is_error |= raw == "error";
                    used = true;
                }
                "calcext:value-type" => is_error |= raw == "error",
                "table:formula" => {
                    used = true;
                    bytes += raw.len() as u64;
                }
                _ => {}
            }
        }
        let reads_content = (value.is_none() && is_string)
            || (is_error && matches!(value, Some(("office:string-value", ""))));
        if reads_content {
            used = true;
            bytes += content_bytes(xml, &mut inner)?;
        } else {
            xml.read_to_end_into(element.name(), &mut inner).map_err(|_| UNREADABLE)?;
        }
        if used && repeats > 0 {
            let (left, right) = sheets.columns.unwrap_or((column, 0));
            width = column + repeats;
            sheets.columns = Some((left.min(column), right.max(width)));
            sheets.add_text(bytes.saturating_mul(repeats * row_repeats.max(1)))?;
        }
        column += repeats;
    }
    if width > 0 {
        sheets.row(row, row_repeats, width)?;
    }
    Ok(())
}

/// The bytes of text in a cell, up to the first end of a cell, as calamine reads it.
fn content_bytes<R: std::io::Read>(xml: &mut Xml<R>, buf: &mut Vec<u8>) -> Result<u64, String> {
    let (mut bytes, mut spaces) = (0, 0);
    loop {
        bytes += match next_event(xml, buf)? {
            Event::Text(text) => text.len() as u64,
            // A reference stands for no more bytes than it is written with.
            Event::GeneralRef(name) => name.len() as u64,
            Event::End(element) if is_cell(element.name()) => return Ok(bytes),
            Event::Start(element) => match element.name().as_ref() {
                "office:annotation" => {
                    while !matches!(next_event(xml, buf)?, Event::End(end) if end.name().as_ref() == "office:annotation")
                    {}
                    0
                }
                "text:s" => {
                    let more = count(&element, "text:c")?.min(MAX_CELL_SPACES - spaces);
                    spaces += more;
                    more
                }
                "text:p" | "text:tab" | "text:line-break" => 1,
                _ => 0,
            },
            _ => 0,
        };
        if bytes > MAX_UNFOLDED_TEXT {
            return Err(TOO_LARGE.into());
        }
    }
}
