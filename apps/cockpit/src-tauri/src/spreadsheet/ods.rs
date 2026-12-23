//! Reads one sheet of an `.ods` in a single pass over its XML, keeping only the cells that are
//! shown. A few bytes can stand for billions of cells (`number-columns-repeated`), so repeats are
//! counted, never unfolded: memory depends on the window, not on the file.

use std::fs;
use std::io::{self, BufReader, Read};
use std::path::Path;

use quick_xml::events::{BytesStart, Event};

use super::{MAX_CELL_CHARS, SheetNames, SpreadsheetData, TOO_LARGE, Window};

const UNREADABLE: &str = "This workbook could not be read.";
const PROTECTED: &str = "This workbook is password protected.";
/// The size of a sheet, as office apps have it.
const SHEET_ROWS: u64 = 1_048_576;
const SHEET_COLUMNS: u64 = 16_384;
/// Unzipped bytes read from `content.xml`, and from one piece of it (a text, a tag).
const MAX_CONTENT_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_EVENT_BYTES: u64 = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES: u64 = 16 * 1024 * 1024;
/// How deeply elements may be nested. The XML reader keeps the name of every open element, and a
/// tag of a real file holds at most a cell's text as an attribute.
const MAX_DEPTH: usize = 1000;
const MAX_NAME_BYTES: usize = 1024;
const MAX_TAG_BYTES: usize = 1024 * 1024;

/// Reads the sheet named `wanted`, or the first one, and the names of all of them.
pub(super) fn read(
    path: &Path,
    wanted: Option<&str>,
    max_rows: usize,
) -> Result<SpreadsheetData, String> {
    let file = BufReader::new(fs::File::open(path).map_err(|e| e.to_string())?);
    let mut zip = zip::ZipArchive::new(file).map_err(|_| UNREADABLE)?;
    if let Ok(manifest) = zip.by_name("META-INF/manifest.xml") {
        let mut text = Vec::new();
        manifest.take(MAX_MANIFEST_BYTES).read_to_end(&mut text).map_err(|_| UNREADABLE)?;
        if String::from_utf8_lossy(&text).contains("encryption-data") {
            return Err(PROTECTED.into());
        }
    }
    let content = zip.by_name("content.xml").map_err(|_| UNREADABLE)?;
    let mut xml = Xml::new(content);

    let mut sheets = SheetNames::default();
    let mut window = None;
    while let Some(element) = xml.start(0)? {
        if element.name().as_ref() != "table:table" {
            continue;
        }
        let Some(name) = attribute(&element, "table:name")? else {
            continue;
        };
        let name = decode(name)?;
        let chosen = window.is_none() && wanted.is_none_or(|wanted| wanted == name);
        sheets.push(name)?;
        if chosen {
            window = Some(read_table(&mut xml, Window::new(max_rows))?);
        } else {
            xml.skip()?;
        }
    }
    let mut data = SpreadsheetData::new(sheets.list, wanted);
    if !data.sheets.is_empty() {
        data.show(window.map(Window::finish));
    }
    Ok(data)
}

/// Reads up to the end of the table that was just opened.
fn read_table<R: Read>(xml: &mut Xml<R>, mut window: Window) -> Result<Window, String> {
    let table = xml.depth;
    let mut row = 0;
    while let Some(element) = xml.start(table)? {
        match element.name().as_ref() {
            "table:table-row" => {
                let repeats =
                    count(&element, "table:number-rows-repeated")?.min(SHEET_ROWS - row);
                read_row(xml, &mut window, row, repeats)?;
                row += repeats;
            }
            "table:table" => xml.skip()?,
            // Rows can be inside groups of rows.
            _ => {}
        }
    }
    Ok(window)
}

fn read_row<R: Read>(
    xml: &mut Xml<R>,
    window: &mut Window,
    row: u64,
    row_repeats: u64,
) -> Result<(), String> {
    let depth = xml.depth;
    let mut column = 0;
    while let Some(element) = xml.start(depth)? {
        if !matches!(element.name().as_ref(), "table:table-cell" | "table:covered-table-cell") {
            xml.skip()?;
            continue;
        }
        let repeats =
            count(&element, "table:number-columns-repeated")?.min(SHEET_COLUMNS - column);
        let value = Value::of(&element)?;
        let (from, to) = (column, column + repeats);
        column = to;
        if matches!(value, Value::Empty) || from == to || row_repeats == 0 {
            xml.skip()?;
            continue;
        }
        // Both fit: the sheet's size bounds them.
        let (rows, columns) =
            window.cover(row as u32..(row + row_repeats) as u32, from as u32..to as u32);
        if rows.is_empty() || columns.is_empty() {
            xml.skip()?;
            continue;
        }
        let text = match value {
            Value::Content => read_text(xml)?,
            Value::Text(text) => {
                xml.skip()?;
                text
            }
            Value::Empty => unreachable!("skipped above"),
        };
        window.fill(rows, columns, &text);
    }
    Ok(())
}

/// What a cell holds, as its attributes say it.
enum Value {
    Empty,
    /// The value is an attribute.
    Text(String),
    /// The value is the text inside the cell.
    Content,
}

impl Value {
    /// The first value attribute wins. Without one, a "string" cell shows its content; so does an
    /// error, which some apps write as a string with an empty value.
    fn of(cell: &BytesStart) -> Result<Self, String> {
        let mut value = None;
        let (mut is_string, mut is_error) = (false, false);
        for (key, raw) in attributes(cell)? {
            match key {
                "office:value" | "office:string-value" | "office:date-value"
                | "office:time-value" | "office:boolean-value" => {
                    value = value.or(Some((key, raw)));
                }
                "office:value-type" => {
                    is_string = if value.is_none() { raw == "string" } else { is_string };
                    is_error |= raw == "error";
                }
                "calcext:value-type" => is_error |= raw == "error",
                _ => {}
            }
        }
        Ok(match value {
            None if is_string => Value::Content,
            Some(("office:string-value", "")) if is_error => Value::Content,
            None => Value::Empty,
            Some(("office:value", raw)) => {
                Value::Text(raw.parse::<f64>().map_err(|_| UNREADABLE)?.to_string())
            }
            Some(("office:boolean-value", raw)) => {
                Value::Text((raw == "true" || raw == "TRUE").to_string())
            }
            Some((_, raw)) => Value::Text(decode(raw)?),
        })
    }
}

/// The paragraphs of the cell that was just opened, without its notes, up to one character more
/// than is shown.
fn read_text<R: Read>(xml: &mut Xml<R>) -> Result<String, String> {
    let cell = xml.depth;
    let mut text = Text::default();
    let mut paragraphs = 0;
    // The depth of the paragraph being read.
    let mut paragraph = None;
    loop {
        match xml.next()? {
            Event::Start(element) => match element.name().as_ref() {
                "office:annotation" | "table:table" => xml.skip()?,
                "text:p" | "text:h" => {
                    if paragraphs > 0 {
                        text.push("\n");
                    }
                    paragraphs += 1;
                    paragraph = paragraph.or(Some(xml.depth));
                }
                "text:s" if text.room() > 0 => {
                    let spaces = count(&element, "text:c")?.min(text.room() as u64);
                    text.push(&" ".repeat(spaces as usize));
                }
                "text:tab" => text.push("\t"),
                "text:line-break" => text.push("\n"),
                _ => {}
            },
            Event::Text(part) if paragraph.is_some() => text.push(&part.xml10_content()),
            Event::GeneralRef(name) if paragraph.is_some() => {
                match name.resolve_char_ref().map_err(|_| UNREADABLE)? {
                    Some(character) => text.push(character.encode_utf8(&mut [0; 4])),
                    None => text.push(
                        quick_xml::escape::resolve_predefined_entity(&name).ok_or(UNREADABLE)?,
                    ),
                }
            }
            Event::End(_) => {
                if xml.depth < cell {
                    return Ok(text.text);
                }
                paragraph = paragraph.filter(|&at| xml.depth >= at);
            }
            _ => {}
        }
    }
}

/// The text of a cell while it is read: never much more than is shown.
#[derive(Default)]
struct Text {
    text: String,
    characters: usize,
}

impl Text {
    /// How many more characters are of use.
    fn room(&self) -> usize {
        MAX_CELL_CHARS + 1 - self.characters
    }

    fn push(&mut self, more: &str) {
        for character in more.chars().take(self.room()) {
            self.text.push(character);
            self.characters += 1;
        }
    }
}

/// The XML events, with limits on what is read and how deeply it nests.
struct Xml<R: Read> {
    reader: quick_xml::Reader<BufReader<Limited<R>>>,
    buf: Vec<u8>,
    depth: usize,
}

impl<R: Read> Xml<R> {
    fn new(inner: R) -> Self {
        let limited = Limited { inner, total: MAX_CONTENT_BYTES, event: MAX_EVENT_BYTES, over: false };
        let mut reader = quick_xml::Reader::from_reader(BufReader::new(limited));
        let config = reader.config_mut();
        config.check_end_names = false;
        config.check_comments = false;
        config.expand_empty_elements = true;
        Self { reader, buf: Vec::new(), depth: 0 }
    }

    /// The next event. The end of the file is only one outside all elements.
    fn next(&mut self) -> Result<Event<'static>, String> {
        self.buf.clear();
        self.reader.get_mut().get_mut().event = MAX_EVENT_BYTES;
        let event = self.reader.read_event_into(&mut self.buf).map(Event::into_owned);
        if self.reader.get_ref().get_ref().over {
            return Err(TOO_LARGE.into());
        }
        let event = event.map_err(|_| UNREADABLE)?;
        match &event {
            Event::Start(tag)
                if tag.name().as_ref().len() > MAX_NAME_BYTES || tag.len() > MAX_TAG_BYTES =>
            {
                return Err(TOO_LARGE.into());
            }
            Event::Start(_) => self.depth += 1,
            Event::End(_) => self.depth = self.depth.saturating_sub(1),
            Event::Eof if self.depth > 0 => return Err(UNREADABLE.into()),
            _ => {}
        }
        if self.depth > MAX_DEPTH {
            return Err(TOO_LARGE.into());
        }
        Ok(event)
    }

    /// The next element that opens before the one at `depth` closes.
    fn start(&mut self, depth: usize) -> Result<Option<BytesStart<'static>>, String> {
        loop {
            match self.next()? {
                Event::Start(element) => return Ok(Some(element)),
                Event::End(_) if self.depth < depth => return Ok(None),
                Event::Eof => return Ok(None),
                _ => {}
            }
        }
    }

    /// Reads past the end of the element that was just opened.
    fn skip(&mut self) -> Result<(), String> {
        let depth = self.depth;
        while self.depth >= depth {
            self.next()?;
        }
        Ok(())
    }
}

/// Stops a reader that unzips to more than is allowed.
struct Limited<R> {
    inner: R,
    total: u64,
    event: u64,
    over: bool,
}

impl<R: Read> Read for Limited<R> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let allowed = self.total.min(self.event).min(buf.len() as u64) as usize;
        if allowed == 0 && !buf.is_empty() {
            self.over = true;
            return Err(io::Error::other(TOO_LARGE));
        }
        let read = self.inner.read(&mut buf[..allowed])?;
        self.total -= read as u64;
        self.event -= read as u64;
        Ok(read)
    }
}

/// The attributes of an element, as written.
fn attributes<'a>(element: &'a BytesStart) -> Result<Vec<(&'a str, &'a str)>, String> {
    element
        .attributes()
        .with_checks(false)
        .map(|attribute| {
            let attribute = attribute.map_err(|_| UNREADABLE)?;
            Ok((attribute.key.into_inner(), match attribute.value {
                std::borrow::Cow::Borrowed(value) => value,
                std::borrow::Cow::Owned(_) => return Err(UNREADABLE.to_string()),
            }))
        })
        .collect()
}

fn attribute<'a>(element: &'a BytesStart, name: &str) -> Result<Option<&'a str>, String> {
    Ok(attributes(element)?.into_iter().find(|(key, _)| *key == name).map(|(_, value)| value))
}

fn decode(raw: &str) -> Result<String, String> {
    Ok(quick_xml::escape::unescape(raw).map_err(|_| UNREADABLE)?.into_owned())
}

/// A repeat or space count: absent is one, and what is not a number is refused.
fn count(element: &BytesStart, name: &str) -> Result<u64, String> {
    attribute(element, name)?.map_or(Ok(1), |raw| {
        decode(raw)?.parse().map_err(|_| UNREADABLE.to_string())
    })
}
