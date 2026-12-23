//! Reads one sheet of a spreadsheet for the table: `read_spreadsheet`. What is sent is bounded,
//! whatever the file unfolds to.

mod ods;

use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::io::BufReader;
use std::path::Path;

use calamine::{
    Cell, Data, DataRef, Range, Reader, SheetType, Xls, XlsError, XlsOptions, Xlsb, Xlsx,
    XlsxError, open_workbook,
};
use serde::Serialize;

use crate::file_ops::MAX_BINARY_FILE_BYTES;

/// Default maximum rows of a sheet for `read_spreadsheet`.
pub const DEFAULT_SPREADSHEET_MAX_ROWS: usize = 2_000;
/// Columns of a sheet that `read_spreadsheet` sends; the table draws no more.
pub const MAX_SPREADSHEET_COLUMNS: usize = 200;
/// Cells an `.xls` may unfold to: calamine holds all its sheets as full rectangles.
const MAX_UNFOLDED_CELLS: usize = 5_000_000;
/// A longer cell is cut. Once a sheet has this much text, later cells are cut shorter, so that one
/// long string in every cell stays small. An ordinary full sheet never gets there.
const MAX_CELL_CHARS: usize = 10_000;
const FULL_TEXT_BYTES: usize = 32 * 1024 * 1024;
const SHORT_CELL_CHARS: usize = 100;
const TOO_LARGE: &str = "This workbook is too large to preview.";
/// Names are all sent to the page, so their number, length and size together are limited.
const MAX_SHEETS: usize = 10_000;
const MAX_SHEET_NAME_CHARS: usize = 255;
const MAX_SHEET_NAMES_BYTES: usize = 256 * 1024;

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
    /// Some cells were cut shorter than one cell may be, to keep the sheet small.
    pub text_cut: bool,
}

impl SpreadsheetData {
    /// The sheet names and the chosen sheet (the first without a name), with nothing read yet.
    fn new(sheets: Vec<String>, sheet: Option<&str>) -> Self {
        Self {
            sheet: sheet.map(str::to_owned).or_else(|| sheets.first().cloned()).unwrap_or_default(),
            sheets,
            rows: Vec::new(),
            total_rows: 0,
            total_columns: 0,
            error: None,
            text_cut: false,
        }
    }

    /// Takes what was read of the sheet, or says that it could not be.
    fn show(&mut self, cells: Option<SheetCells>) {
        let Some(cells) = cells else {
            self.error = Some("This sheet could not be read.".into());
            return;
        };
        self.rows = cells.rows;
        self.total_rows = cells.total_rows;
        self.total_columns = cells.total_columns;
        self.text_cut = cells.text_cut;
    }
}

/// The sheet names of a workbook, refused when no real file has such names. A name is never cut:
/// it is what a sheet is asked for by.
#[derive(Default)]
struct SheetNames {
    list: Vec<String>,
    bytes: usize,
}

impl SheetNames {
    fn push(&mut self, name: String) -> Result<(), String> {
        self.bytes += name.len();
        if self.list.len() == MAX_SHEETS
            || self.bytes > MAX_SHEET_NAMES_BYTES
            || name.chars().nth(MAX_SHEET_NAME_CHARS).is_some()
        {
            return Err(TOO_LARGE.into());
        }
        self.list.push(name);
        Ok(())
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
        // The message of `read_binary_file` for the same limit.
        return Err("File exceeds 25 MB limit".into());
    }
    let extension = path.extension().and_then(OsStr::to_str).map(str::to_ascii_lowercase);
    match extension.as_deref() {
        // These two are read cell by cell: a few cells far apart would be gigabytes as a rectangle.
        Some("xlsx" | "xlsm" | "xlam") => {
            let mut book: Xlsx<_> = open_workbook(path).map_err(|e: XlsxError| e.to_string())?;
            read_sheet(&mut book, sheet, |book, name| {
                match book.worksheet_cells_reader(name) {
                    Ok(mut cells) => used_cells(max_rows, || cells.next_cell()).ok(),
                    Err(XlsxError::NotAWorksheet(_)) => Some(SheetCells::default()),
                    Err(_) => None,
                }
            })
        }
        Some("xlsb") => {
            let mut book: Xlsb<_> =
                open_workbook(path).map_err(|e: calamine::XlsbError| e.to_string())?;
            read_sheet(&mut book, sheet, |book, name| {
                let mut cells = book.worksheet_cells_reader(name).ok()?;
                used_cells(max_rows, || cells.next_cell()).ok()
            })
        }
        Some("xls" | "xla") => {
            let file = BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?);
            let mut options = XlsOptions::default();
            options.max_cells = MAX_UNFOLDED_CELLS;
            let mut book = Xls::new_with_options(file, options).map_err(|e| match e {
                XlsError::CellLimitExceeded { .. } => TOO_LARGE.to_string(),
                e => e.to_string(),
            })?;
            read_sheet(&mut book, sheet, |book, name| {
                book.worksheet_range(name).ok().map(|range| range_cells(&range, max_rows))
            })
        }
        // Not through calamine, which unfolds every repeated cell of every sheet as it opens one.
        Some("ods") => ods::read(path, sheet, max_rows),
        _ => Err("Not a spreadsheet".into()),
    }
}

/// What is shown of one sheet. Rows, columns and totals count from its first used cell.
#[derive(Default)]
struct SheetCells {
    rows: Vec<Vec<String>>,
    total_rows: usize,
    total_columns: usize,
    text_cut: bool,
}

/// The sheet names, and what `read` finds in the chosen sheet.
fn read_sheet<R: Reader<BufReader<fs::File>>>(
    book: &mut R,
    sheet: Option<&str>,
    read: impl FnOnce(&mut R, &str) -> Option<SheetCells>,
) -> Result<SpreadsheetData, String> {
    let mut names = SheetNames::default();
    for name in book.sheet_names() {
        names.push(name)?;
    }
    let mut data = SpreadsheetData::new(names.list, sheet);
    if data.sheets.is_empty() {
        return Ok(data);
    }
    let is_chart = book
        .sheets_metadata()
        .iter()
        .any(|s| s.name == data.sheet && s.typ == SheetType::ChartSheet);
    if is_chart {
        data.error = Some("This sheet is a chart. Open the file in its app to see it.".into());
    } else {
        let cells = read(book, &data.sheet);
        data.show(cells);
    }
    Ok(data)
}

/// Copies the text of cells that are sent, cutting the long ones.
#[derive(Default)]
struct Clip {
    bytes: usize,
    /// A cell was cut shorter than `MAX_CELL_CHARS`.
    short: bool,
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
            Some((at, _)) => {
                self.short |= most < MAX_CELL_CHARS;
                format!("{}…", &text[..at])
            }
            None => text.to_owned(),
        };
        self.bytes += out.len();
        out
    }
}

fn range_cells(range: &Range<Data>, max_rows: usize) -> SheetCells {
    let mut clip = Clip::default();
    let mut cells = SheetCells {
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
        text_cut: false,
    };
    cells.text_cut = clip.short;
    cells
}

/// The part of a sheet that is shown, filled cell by cell in any order.
struct Window {
    max_rows: usize,
    /// The first and last used row and column.
    first: (u32, u32),
    last: (u32, u32),
    kept: HashMap<(u32, u32), String>,
    clip: Clip,
}

impl Window {
    fn new(max_rows: usize) -> Self {
        let kept = HashMap::new();
        Self { max_rows, first: (u32::MAX, u32::MAX), last: (0, 0), kept, clip: Clip::default() }
    }

    fn inside(&self, (row, column): (u32, u32)) -> bool {
        ((row - self.first.0) as usize) < self.max_rows
            && ((column - self.first.1) as usize) < MAX_SPREADSHEET_COLUMNS
    }

    /// Counts a block of used cells (neither range empty), and gives the part of it to fill. The
    /// first row and column only move back, so what is outside now stays outside.
    fn cover(
        &mut self,
        rows: std::ops::Range<u32>,
        columns: std::ops::Range<u32>,
    ) -> (std::ops::Range<u32>, std::ops::Range<u32>) {
        self.first = (self.first.0.min(rows.start), self.first.1.min(columns.start));
        self.last = (self.last.0.max(rows.end - 1), self.last.1.max(columns.end - 1));
        let most_rows = u32::try_from(self.max_rows).unwrap_or(u32::MAX);
        let row_end = rows.end.min(self.first.0.saturating_add(most_rows));
        let column_end = columns.end.min(self.first.1.saturating_add(MAX_SPREADSHEET_COLUMNS as u32));
        (rows.start..row_end.max(rows.start), columns.start..column_end.max(columns.start))
    }

    /// Puts `text` in every cell of a block that `cover` gave.
    fn fill(
        &mut self,
        rows: std::ops::Range<u32>,
        columns: std::ops::Range<u32>,
        text: &str,
    ) {
        for row in rows {
            for column in columns.clone() {
                let text = self.clip.text(text);
                self.kept.insert((row, column), text);
            }
            // Cells fall out when a later one is further left.
            if self.kept.len() > self.max_rows.saturating_mul(2 * MAX_SPREADSHEET_COLUMNS) {
                let mut kept = std::mem::take(&mut self.kept);
                kept.retain(|&at, _| self.inside(at));
                self.kept = kept;
            }
        }
    }

    fn finish(mut self) -> SheetCells {
        if self.first.0 == u32::MAX {
            return SheetCells::default();
        }
        let total_rows = (self.last.0 - self.first.0) as usize + 1;
        let total_columns = (self.last.1 - self.first.1) as usize + 1;
        let width = total_columns.min(MAX_SPREADSHEET_COLUMNS);
        let mut rows = vec![vec![String::new(); width]; total_rows.min(self.max_rows)];
        for (at, text) in std::mem::take(&mut self.kept) {
            if self.inside(at) {
                rows[(at.0 - self.first.0) as usize][(at.1 - self.first.1) as usize] = text;
            }
        }
        SheetCells { rows, total_rows, total_columns, text_cut: self.clip.short }
    }
}

/// Reads a sheet cell by cell, keeping only what is shown.
fn used_cells<'a, E>(
    max_rows: usize,
    mut next: impl FnMut() -> Result<Option<Cell<DataRef<'a>>>, E>,
) -> Result<SheetCells, E> {
    let mut window = Window::new(max_rows);
    while let Some(cell) = next()? {
        if *cell.get_value() == DataRef::Empty {
            continue;
        }
        let (row, column) = cell.get_position();
        let (rows, columns) =
            window.cover(row..row.saturating_add(1), column..column.saturating_add(1));
        if rows.is_empty() || columns.is_empty() {
            continue;
        }
        match cell.get_value() {
            DataRef::SharedString(text) => window.fill(rows, columns, text),
            DataRef::String(text) => window.fill(rows, columns, text),
            other => window.fill(rows, columns, &cell_text(&Data::from(other.clone()))),
        }
    }
    Ok(window.finish())
}
