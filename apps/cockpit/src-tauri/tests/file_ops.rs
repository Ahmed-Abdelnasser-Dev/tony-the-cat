use std::fs;
use std::io::Write as _;
#[cfg(unix)]
use std::path::Path;

use tempfile::tempdir;
use tony_the_cat_desktop::cockpit::list_directory;
use tony_the_cat_desktop::file_ops::{
    MAX_BINARY_FILE_BYTES, cell_text, copy_paths, create_dir, create_file, mime_for_path, move_paths, read_binary_file,
    read_spreadsheet, rename_path,
};
use tony_the_cat_desktop::media_stream::MediaRegistry;
use tony_the_cat_desktop::navigation::is_app_page;

#[test]
fn list_directory_hides_dotfiles_and_build_dirs_by_default_and_shows_when_included() {
    let dir = tempdir().unwrap();
    fs::write(dir.path().join(".env"), "SECRET=1").unwrap();
    fs::create_dir(dir.path().join(".git")).unwrap();
    fs::create_dir(dir.path().join("node_modules")).unwrap();
    fs::create_dir(dir.path().join("target")).unwrap();
    fs::create_dir(dir.path().join("src")).unwrap();
    fs::write(dir.path().join("README.md"), "# hi").unwrap();

    let visible = list_directory(dir.path(), false).unwrap();
    let visible_names: Vec<&str> = visible.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(visible_names, vec!["src", "README.md"]);
    assert!(visible.iter().all(|e| !e.is_hidden));
    assert!(visible.iter().all(|e| e.modified_ms.is_some()));

    let all = list_directory(dir.path(), true).unwrap();
    let hidden_names: Vec<&str> = all
        .iter()
        .filter(|e| e.is_hidden)
        .map(|e| e.name.as_str())
        .collect();
    assert!(hidden_names.contains(&".env"));
    assert!(hidden_names.contains(&".git"));
    assert!(hidden_names.contains(&"node_modules"));
    assert!(hidden_names.contains(&"target"));
    assert!(all.iter().all(|e| e.modified_ms.is_some()));
}

#[test]
fn create_file_and_dir_reject_invalid_names_and_collisions() {
    let dir = tempdir().unwrap();

    for bad in ["", "   ", ".", "..", "a/b", "a\\b", "sub/file.txt"] {
        assert!(create_file(dir.path(), bad).is_err(), "expected create_file to reject {bad:?}");
        assert!(create_dir(dir.path(), bad).is_err(), "expected create_dir to reject {bad:?}");
    }

    let created_file = create_file(dir.path(), "notes.txt").unwrap();
    assert!(std::path::Path::new(&created_file).is_file());
    assert!(create_file(dir.path(), "notes.txt").is_err(), "collision must fail");

    let created_dir = create_dir(dir.path(), "docs").unwrap();
    assert!(std::path::Path::new(&created_dir).is_dir());
    assert!(create_dir(dir.path(), "docs").is_err(), "collision must fail");
}

#[test]
fn rename_path_renames_in_same_dir_and_rejects_bad_names_and_collisions() {
    let dir = tempdir().unwrap();
    let a = dir.path().join("a.txt");
    let b = dir.path().join("b.txt");
    fs::write(&a, "alpha").unwrap();
    fs::write(&b, "beta").unwrap();

    assert!(rename_path(&a, "").is_err());
    assert!(rename_path(&a, "..").is_err());
    assert!(rename_path(&a, "sub/c.txt").is_err());
    assert!(rename_path(&a, "sub\\c.txt").is_err());
    assert!(rename_path(&a, "b.txt").is_err(), "collision must fail");

    let renamed = rename_path(&a, "c.txt").unwrap();
    assert_eq!(std::path::PathBuf::from(&renamed), dir.path().join("c.txt"));
    assert!(!a.exists());
    assert_eq!(fs::read_to_string(&renamed).unwrap(), "alpha");
}

#[test]
fn copy_paths_copies_recursively_auto_renames_collisions_and_rejects_self_or_descendant() {
    let dir = tempdir().unwrap();
    let src_dir = dir.path().join("folder");
    let nested = src_dir.join("sub");
    fs::create_dir_all(&nested).unwrap();
    fs::write(nested.join("inner.txt"), "hello").unwrap();

    let src_file = dir.path().join("report.txt");
    fs::write(&src_file, "v1").unwrap();

    let dest = dir.path().join("dest");
    fs::create_dir(&dest).unwrap();

    // First copy of file and folder
    let out1 = copy_paths(&[src_file.clone(), src_dir.clone()], &dest).unwrap();
    assert_eq!(out1.len(), 2);
    assert_eq!(fs::read_to_string(dest.join("report.txt")).unwrap(), "v1");
    assert_eq!(fs::read_to_string(dest.join("folder/sub/inner.txt")).unwrap(), "hello");

    // Second copy auto-renames to `report copy.txt` and `folder copy`
    let out2 = copy_paths(&[src_file.clone(), src_dir.clone()], &dest).unwrap();
    assert_eq!(std::path::PathBuf::from(&out2[0]), dest.join("report copy.txt"));
    assert_eq!(std::path::PathBuf::from(&out2[1]), dest.join("folder copy"));
    assert_eq!(fs::read_to_string(dest.join("folder copy/sub/inner.txt")).unwrap(), "hello");

    // Third copy auto-renames to `report copy 2.txt` and `folder copy 2`
    let out3 = copy_paths(&[src_file.clone(), src_dir.clone()], &dest).unwrap();
    assert_eq!(std::path::PathBuf::from(&out3[0]), dest.join("report copy 2.txt"));
    assert_eq!(std::path::PathBuf::from(&out3[1]), dest.join("folder copy 2"));

    // Reject copying a directory into itself or a descendant
    assert!(copy_paths(std::slice::from_ref(&src_dir), &src_dir).is_err());
    assert!(copy_paths(std::slice::from_ref(&src_dir), &nested).is_err());
}

#[test]
fn move_paths_moves_with_collision_renaming_and_rejects_self_or_descendant() {
    let dir = tempdir().unwrap();
    let dest = dir.path().join("dest");
    fs::create_dir(&dest).unwrap();
    fs::write(dest.join("item.txt"), "existing").unwrap();

    let src_file = dir.path().join("item.txt");
    fs::write(&src_file, "moved").unwrap();

    let moved = move_paths(std::slice::from_ref(&src_file), &dest).unwrap();
    assert_eq!(moved.len(), 1);
    assert_eq!(std::path::PathBuf::from(&moved[0]), dest.join("item copy.txt"));
    assert!(!src_file.exists());
    assert_eq!(fs::read_to_string(dest.join("item copy.txt")).unwrap(), "moved");

    // Reject moving a directory into itself or a descendant
    let folder = dir.path().join("tree");
    let child = folder.join("branch");
    fs::create_dir_all(&child).unwrap();
    assert!(move_paths(std::slice::from_ref(&folder), &folder).is_err());
    assert!(move_paths(std::slice::from_ref(&folder), &child).is_err());
    assert!(folder.is_dir());
}

#[test]
fn read_binary_file_reads_small_files_and_rejects_over_25mb() {
    let dir = tempdir().unwrap();
    let small = dir.path().join("sample.png");
    fs::write(&small, b"\x89PNG\r\n\x1a\n").unwrap();

    assert_eq!(read_binary_file(&small, None).unwrap(), b"\x89PNG\r\n\x1a\n");

    // Create a file 1 byte over the 25 MB hard cap using sparse/seek write
    let big = dir.path().join("huge.bin");
    let mut f = fs::File::create(&big).unwrap();
    f.set_len(MAX_BINARY_FILE_BYTES + 1).unwrap();
    f.flush().unwrap();

    let err = read_binary_file(&big, None).unwrap_err();
    assert!(
        err.contains("File exceeds 25 MB limit"),
        "expected 25 MB limit error, got: {err}"
    );
}

#[test]
fn audio_files_have_audio_mime_types() {
    for (name, mime) in [
        ("a.mp3", "audio/mpeg"),
        ("a.wav", "audio/wav"),
        ("a.ogg", "audio/ogg"),
        ("a.oga", "audio/ogg"),
        ("a.opus", "audio/ogg"),
        ("a.FLAC", "audio/flac"),
        ("a.m4a", "audio/mp4"),
        ("a.aac", "audio/aac"),
    ] {
        assert_eq!(mime_for_path(std::path::Path::new(name)), mime, "{name}");
    }
}

/// Asks the media server for `url`, the way a video player does: (status line + headers, body).
fn get(url: &str, range: Option<&str>) -> (String, Vec<u8>) {
    let (host, path) = url.strip_prefix("http://").unwrap().split_once('/').unwrap();
    let mut socket = std::net::TcpStream::connect(host).unwrap();
    socket.set_read_timeout(Some(std::time::Duration::from_secs(5))).unwrap();
    let range = range.map(|r| format!("Range: {r}\r\n")).unwrap_or_default();
    write!(socket, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n{range}\r\n").unwrap();
    let mut reply = Vec::new();
    std::io::Read::read_to_end(&mut socket, &mut reply).unwrap();
    let split = reply.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
    (String::from_utf8_lossy(&reply[..split]).to_lowercase(), reply[split + 4..].to_vec())
}

fn media_file(bytes: &[u8]) -> (tempfile::TempDir, MediaRegistry, String) {
    let dir = tempdir().unwrap();
    let media = dir.path().join("clip.mp4");
    fs::write(&media, bytes).unwrap();
    let registry = MediaRegistry::new();
    let url = registry.open(media).unwrap();
    (dir, registry, url)
}

#[test]
fn media_is_served_over_loopback_http_because_webkitgtk_cannot_play_custom_schemes() {
    let (_dir, _registry, url) = media_file(b"0123456789abcdefghij");
    assert!(url.starts_with("http://127.0.0.1:"), "{url}");
    let (head, body) = get(&url, None);
    assert!(head.starts_with("http/1.1 200"), "{head}");
    assert!(head.contains("content-type: video/mp4"), "{head}");
    assert!(head.contains("accept-ranges: bytes"), "{head}");
    assert_eq!(body, b"0123456789abcdefghij");
}

#[test]
fn media_ranges_support_seeking() {
    let (_dir, _registry, url) = media_file(b"0123456789abcdefghij");
    for (range, content_range, wanted) in [
        ("bytes=0-9", "bytes 0-9/20", &b"0123456789"[..]),
        ("bytes=15-", "bytes 15-19/20", b"fghij"),
        ("bytes=-3", "bytes 17-19/20", b"hij"),
        ("bytes=18-999", "bytes 18-19/20", b"ij"),
    ] {
        let (head, body) = get(&url, Some(range));
        assert!(head.starts_with("http/1.1 206"), "{range}: {head}");
        assert!(head.contains(&format!("content-range: {content_range}")), "{range}: {head}");
        assert_eq!(body, wanted, "{range}");
    }
    let (head, _) = get(&url, Some("bytes=20-"));
    assert!(head.starts_with("http/1.1 416"), "{head}");
}

#[test]
fn media_needs_a_token_that_was_not_revoked() {
    let (_dir, registry, url) = media_file(b"0123456789");
    let guess = format!("{}/not-a-real-token", url.rsplit_once('/').unwrap().0);
    assert!(get(&guess, None).0.starts_with("http/1.1 403"));
    assert!(registry.revoke(&url));
    assert!(get(&url, None).0.starts_with("http/1.1 403"));
}

#[test]
fn moving_into_the_same_folder_changes_nothing() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("blob.xyz");
    fs::write(&file, "x").unwrap();
    let moved = move_paths(std::slice::from_ref(&file), dir.path()).unwrap();
    assert_eq!(moved, [file.to_string_lossy()]);
    assert!(file.exists());
    assert!(!dir.path().join("blob copy.xyz").exists());
}

#[cfg(unix)]
#[test]
fn copying_keeps_links_as_links() {
    use std::os::unix::fs::symlink;
    let dir = tempdir().unwrap();
    let (tree, dest) = (dir.path().join("tree"), dir.path().join("dest"));
    fs::create_dir_all(tree.join("real")).unwrap();
    fs::create_dir(&dest).unwrap();
    symlink("real", tree.join("to-folder")).unwrap();
    symlink("nowhere", tree.join("broken")).unwrap();

    copy_paths(&[tree.clone(), tree.join("to-folder")], &dest).unwrap();

    for (link, target) in [("tree/to-folder", "real"), ("tree/broken", "nowhere"), ("to-folder", "real")] {
        assert_eq!(fs::read_link(dest.join(link)).unwrap(), Path::new(target), "{link}");
    }
}

#[cfg(unix)]
#[test]
fn a_copy_that_fails_leaves_nothing_behind() {
    let dir = tempdir().unwrap();
    let (tree, dest) = (dir.path().join("tree"), dir.path().join("dest"));
    fs::create_dir_all(&tree).unwrap();
    fs::create_dir(&dest).unwrap();
    fs::write(tree.join("fine.txt"), "x").unwrap();
    // A socket cannot be copied.
    let _socket = std::os::unix::net::UnixListener::bind(tree.join("live.sock")).unwrap();

    assert!(copy_paths(std::slice::from_ref(&tree), &dest).is_err());
    assert!(!dest.join("tree").exists());
    assert!(tree.join("fine.txt").exists());
}

#[test]
fn spreadsheet_dates_read_as_dates() {
    use calamine::{Data, ExcelDateTime, ExcelDateTimeType};
    let cell = |value, kind| cell_text(&Data::DateTime(ExcelDateTime::new(value, kind, false)));
    assert_eq!(cell(46379.0, ExcelDateTimeType::DateTime), "2026-12-23");
    assert_eq!(cell(46379.5, ExcelDateTimeType::DateTime), "2026-12-23 12:00:00");
    assert_eq!(cell(0.25, ExcelDateTimeType::DateTime), "06:00:00");
    assert_eq!(cell(1.5, ExcelDateTimeType::TimeDelta), "36:00:00");
    assert_eq!(cell_text(&Data::Float(12.5)), "12.5");
}

/// A workbook with the given sheets: name, kind ("worksheet" or "chartsheet") and XML.
fn workbook(path: &std::path::Path, sheets: &[(&str, &str, String)]) {
    workbook_with_strings(path, sheets, &[]);
}

/// The same, with shared strings that cells name by their place (`t="s"`).
fn workbook_with_strings(path: &std::path::Path, sheets: &[(&str, &str, String)], strings: &[&str]) {
    use std::io::Write as _;
    const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    let mut add = |name: String, xml: &str| {
        let stored = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.start_file(name, stored).unwrap();
        zip.write_all(xml.as_bytes()).unwrap();
    };
    let (mut list, mut rels) = (String::new(), String::new());
    for (i, (name, kind, xml)) in sheets.iter().enumerate() {
        let id = i + 1;
        list += &format!(r#"<sheet name="{name}" sheetId="{id}" r:id="r{id}"/>"#);
        rels += &format!(r#"<Relationship Id="r{id}" Type="{REL}/{kind}" Target="s{id}.xml"/>"#);
        add(format!("xl/s{id}.xml"), xml);
    }
    if !strings.is_empty() {
        let items: String = strings.iter().map(|t| format!("<si><t>{t}</t></si>")).collect();
        add("xl/sharedStrings.xml".into(), &format!("<sst>{items}</sst>"));
        rels += &format!(r#"<Relationship Id="rs" Type="{REL}/sharedStrings" Target="sharedStrings.xml"/>"#);
    }
    add(
        "_rels/.rels".into(),
        &format!(r#"<Relationships><Relationship Id="r0" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>"#),
    );
    add(
        "xl/workbook.xml".into(),
        &format!(r#"<workbook xmlns:r="{REL}"><sheets>{list}</sheets></workbook>"#),
    );
    add("xl/_rels/workbook.xml.rels".into(), &format!("<Relationships>{rels}</Relationships>"));
    zip.finish().unwrap();
}

/// A worksheet of numbers: `rows` rows of `columns` cells, counting up from `first`.
fn numbers(first: usize, rows: usize, columns: usize) -> String {
    let body: String = (0..rows)
        .map(|r| {
            let cells: String = (0..columns).map(|c| format!("<c><v>{}</v></c>", first + r + c)).collect();
            format!("<row>{cells}</row>")
        })
        .collect();
    format!("<worksheet><sheetData>{body}</sheetData></worksheet>")
}

#[test]
fn a_spreadsheet_gives_every_sheet_name_and_the_rows_of_one_sheet() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("book.xlsx");
    workbook(&path, &[("One", "worksheet", numbers(1, 3, 2)), ("Two", "worksheet", numbers(100, 2, 2))]);

    let first = read_spreadsheet(&path, None, 2).unwrap();
    assert_eq!(first.sheets, ["One", "Two"]);
    assert_eq!(first.sheet, "One");
    assert_eq!(first.rows, [["1", "2"], ["2", "3"]]);
    assert_eq!((first.total_rows, first.total_columns, first.error), (3, 2, None));

    let second = read_spreadsheet(&path, Some("Two"), 10).unwrap();
    assert_eq!(second.sheet, "Two");
    assert_eq!(second.rows, [["100", "101"], ["101", "102"]]);
}

#[test]
fn a_wide_sheet_sends_only_200_columns_and_says_how_many_it_has() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("wide.xlsx");
    workbook(&path, &[("Wide", "worksheet", numbers(0, 2, 240))]);
    let data = read_spreadsheet(&path, None, 10).unwrap();
    assert_eq!(data.rows[0].len(), 200);
    assert_eq!(data.total_columns, 240);
}

#[test]
fn a_chart_or_broken_sheet_has_a_message_and_the_others_still_open() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("mixed.xlsx");
    workbook(
        &path,
        &[
            ("Chart", "chartsheet", "<chartsheet/>".into()),
            ("Broken", "worksheet", "<worksheet><sheetData><row></nope>".into()),
            ("Good", "worksheet", numbers(7, 1, 1)),
        ],
    );
    let chart = read_spreadsheet(&path, None, 10).unwrap();
    assert_eq!(chart.sheets, ["Chart", "Broken", "Good"]);
    assert_eq!(chart.error.as_deref(), Some("This sheet is a chart. Open the file in its app to see it."));
    let broken = read_spreadsheet(&path, Some("Broken"), 10).unwrap();
    assert_eq!(broken.error.as_deref(), Some("This sheet could not be read."));
    let good = read_spreadsheet(&path, Some("Good"), 10).unwrap();
    assert_eq!((good.error, good.rows), (None, vec![vec!["7".to_string()]]));
}

#[test]
fn a_spreadsheet_over_25_mb_is_refused_like_a_binary_file() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("huge.xlsx");
    fs::File::create(&path).unwrap().set_len(MAX_BINARY_FILE_BYTES + 1).unwrap();
    assert_eq!(read_spreadsheet(&path, None, 10).unwrap_err(), "File exceeds 25 MB limit");
    assert_eq!(read_binary_file(&path, None).unwrap_err(), "File exceeds 25 MB limit");
}

fn sparse(cells: &[&str]) -> String {
    let body: String = cells.iter().map(|r| format!(r#"<c r="{r}"><v>1</v></c>"#)).collect();
    format!("<worksheet><sheetData><row>{body}</row></sheetData></worksheet>")
}

#[test]
fn cells_far_apart_are_read_without_the_rectangle_between_them() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("sparse.xlsx");
    workbook(&path, &[("Near", "worksheet", sparse(&["A1", "CL1000000"])), ("Far", "worksheet", sparse(&["XFD1048576", "A1"]))]);

    let near = read_spreadsheet(&path, None, 3).unwrap();
    assert_eq!((near.total_rows, near.total_columns, near.error), (1_000_000, 90, None));
    assert_eq!(near.rows.len(), 3);
    assert_eq!((near.rows[0].len(), near.rows[0][0].as_str(), near.rows[0][89].as_str()), (90, "1", ""));

    let far = read_spreadsheet(&path, Some("Far"), 2).unwrap();
    assert_eq!((far.total_rows, far.total_columns), (1_048_576, 16_384));
    assert_eq!((far.rows.len(), far.rows[0].len(), far.rows[0][0].as_str()), (2, 200, "1"));
}

#[test]
fn a_sheet_starts_at_its_first_used_row_and_column_in_any_cell_order() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("offset.xlsx");
    workbook(&path, &[("S", "worksheet", sparse(&["D5", "C3", "B4"]))]);
    let data = read_spreadsheet(&path, None, 10).unwrap();
    assert_eq!((data.total_rows, data.total_columns), (3, 3));
    assert_eq!(data.rows, [["", "1", ""], ["1", "", ""], ["", "", "1"]]);
}

/// An `.ods` with one sheet made of these rows.
fn ods(path: &std::path::Path, rows: &str) {
    ods_sheets(path, &[rows]);
}

/// An `.ods` with a sheet for each entry, named S, SS and so on.
fn ods_sheets(path: &std::path::Path, sheets: &[&str]) {
    use std::io::Write as _;
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    let stored = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("mimetype", stored).unwrap();
    zip.write_all(b"application/vnd.oasis.opendocument.spreadsheet").unwrap();
    zip.start_file("META-INF/manifest.xml", stored).unwrap();
    zip.write_all(b"<manifest:manifest/>").unwrap();
    zip.start_file("content.xml", stored).unwrap();
    let tables: String = sheets
        .iter()
        .enumerate()
        .map(|(i, rows)| format!(r#"<table:table table:name="{}">{rows}</table:table>"#, "S".repeat(i + 1)))
        .collect();
    write!(
        zip,
        "<office:document-content><office:body><office:spreadsheet>{tables}</office:spreadsheet></office:body></office:document-content>"
    )
    .unwrap();
    zip.finish().unwrap();
}

const ODS_CELL: &str = r#"<table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell>"#;

#[test]
fn an_ods_reads_from_its_first_used_cell() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("a.ods");
    // Formatting repeated to the end of the sheet, as office apps write it, costs nothing.
    ods(&path, &format!(
        r#"<table:table-row table:number-rows-repeated="2"><table:table-cell table:number-columns-repeated="16384"/></table:table-row><table:table-row><table:table-cell/>{ODS_CELL}<table:table-cell table:number-columns-repeated="16000"/></table:table-row><table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>"#
    ));
    let data = read_spreadsheet(&path, None, 10).unwrap();
    assert_eq!((data.sheets, data.total_rows, data.total_columns), (vec!["S".to_string()], 1, 1));
    assert_eq!(data.rows, [["x"]]);
}

/// A row of 1,000 cells with these attributes, repeated 20,000 times.
fn huge_row(rows: &str, cell: &str) -> String {
    format!(
        r#"<table:table-row table:number-rows-repeated="{rows}"><table:table-cell {cell} table:number-columns-repeated="1000"/></table:table-row>"#
    )
}

#[test]
fn an_ods_that_would_unfold_to_millions_of_cells_is_refused() {
    let dir = tempdir().unwrap();
    let number = r#"office:value-type="float" office:value="1""#;
    let apart = format!(
        r#"<table:table-row>{ODS_CELL}</table:table-row><table:table-row table:number-rows-repeated="100000"><table:table-cell/></table:table-row><table:table-row><table:table-cell table:number-columns-repeated="89"/>{ODS_CELL}</table:table-row>"#
    );
    // calamine stops a text cell at the first end of a cell, so it reads the second cell here.
    let nested = r#"<table:table-row table:number-rows-repeated="20000"><table:table-cell office:value-type="string"><table:table-cell></table:table-cell><table:table-cell office:value="1" table:number-columns-repeated="1000"/></table:table-row>"#;
    let cases: Vec<(&str, Vec<String>)> = vec![
        ("apart", vec![apart]),
        ("repeated", vec![huge_row("20000", number)]),
        ("no-value-type", vec![huge_row("20000", r#"office:value="1""#)]),
        ("string-value", vec![huge_row("20000", r#"office:string-value="a""#)]),
        ("date-value", vec![huge_row("20000", r#"office:date-value="2026-01-01""#)]),
        ("time-value", vec![huge_row("20000", r#"office:time-value="PT1H""#)]),
        ("boolean-value", vec![huge_row("20000", r#"office:boolean-value="true""#)]),
        ("formula", vec![huge_row("20000", r#"table:formula="of:=1""#)]),
        ("escaped-repeat", vec![huge_row("&#50;0000", number)]),
        ("nested-cell", vec![nested.to_string()]),
        // Each sheet is under the limit; calamine holds them all.
        ("two-sheets", vec![huge_row("3000", number), huge_row("3000", number)]),
    ];
    for (name, sheets) in cases {
        let path = dir.path().join(format!("{name}.ods"));
        ods_sheets(&path, &sheets.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(read_spreadsheet(&path, None, 10).unwrap_err(), "This workbook is too large to preview.", "{name}");
    }
    let path = dir.path().join("unreadable-repeat.ods");
    ods(&path, &huge_row("many", number));
    assert!(read_spreadsheet(&path, None, 10).is_err());
}

#[test]
fn an_ods_with_much_repeated_text_is_refused() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("text.ods");
    let long = "x".repeat(32_000);
    for cell in [
        format!(r#"<table:table-cell office:value-type="string" table:number-columns-repeated="200"><text:p>{long}</text:p></table:table-cell>"#),
        format!(r#"<table:table-cell office:string-value="{long}" table:number-columns-repeated="200"/>"#),
        r#"<table:table-cell office:value-type="string" table:number-columns-repeated="200"><text:p><text:s text:c="32000"/></text:p></table:table-cell>"#.to_string(),
    ] {
        ods(&path, &format!(r#"<table:table-row table:number-rows-repeated="2000">{cell}</table:table-row>"#));
        assert_eq!(read_spreadsheet(&path, None, 10).unwrap_err(), "This workbook is too large to preview.");
    }
}

#[test]
fn a_note_on_a_far_cell_does_not_make_it_part_of_the_sheet() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("note.ods");
    ods(&path, &format!(
        r#"<table:table-row>{ODS_CELL}</table:table-row><table:table-row table:number-rows-repeated="1000000"><table:table-cell/></table:table-row><table:table-row><table:table-cell table:number-columns-repeated="90"/><table:table-cell><office:annotation><text:p>note</text:p></office:annotation></table:table-cell></table:table-row>"#
    ));
    let data = read_spreadsheet(&path, None, 10).unwrap();
    assert_eq!((data.total_rows, data.total_columns), (1, 1));
}

#[test]
fn long_cell_text_is_cut_at_10_000_characters() {
    let dir = tempdir().unwrap();
    let long = "é".repeat(12_000);
    let exact = "é".repeat(10_000);
    let cut = format!("{}…", "é".repeat(9_999));

    let path = dir.path().join("long.xlsx");
    let row = r#"<c t="s"><v>0</v></c><c t="s"><v>1</v></c>"#;
    let inline = format!(r#"<c t="inlineStr"><is><t>{long}</t></is></c>"#);
    let sheet = format!("<worksheet><sheetData><row>{row}{inline}</row></sheetData></worksheet>");
    workbook_with_strings(&path, &[("S", "worksheet", sheet)], &[&long, &exact]);
    assert_eq!(read_spreadsheet(&path, None, 10).unwrap().rows, [[cut.clone(), exact.clone(), cut.clone()]]);

    let path = dir.path().join("long.ods");
    ods(&path, &format!(r#"<table:table-row><table:table-cell office:value-type="string"><text:p>{long}</text:p></table:table-cell></table:table-row>"#));
    assert_eq!(read_spreadsheet(&path, None, 10).unwrap().rows, [[cut]]);
}

#[test]
fn one_long_string_in_every_cell_stays_small() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("same.xlsx");
    let row = format!("<row>{}</row>", r#"<c t="s"><v>0</v></c>"#.repeat(200));
    let sheet = format!("<worksheet><sheetData>{}</sheetData></worksheet>", row.repeat(2_000));
    workbook_with_strings(&path, &[("S", "worksheet", sheet)], &[&"x".repeat(32_000)]);

    let data = read_spreadsheet(&path, None, 2_001).unwrap();
    assert_eq!((data.rows.len(), data.rows[0].len()), (2_000, 200));
    let bytes: usize = data.rows.iter().flatten().map(String::len).sum();
    assert!(bytes < 32 * 1024 * 1024, "{bytes}");
    assert!(data.rows.iter().flatten().all(|cell| cell.starts_with('x') && cell.ends_with('…')));
}

/// A BIFF8 `.xls` with one sheet holding the number 1 in these cells.
fn xls(path: &std::path::Path, cells: &[(u16, u16)]) {
    use std::io::Write as _;
    fn record(out: &mut Vec<u8>, id: u16, data: &[u8]) {
        out.extend(id.to_le_bytes());
        out.extend((data.len() as u16).to_le_bytes());
        out.extend(data);
    }
    let bof = |kind: u16| {
        let mut data = vec![0, 6];
        data.extend(kind.to_le_bytes());
        data.resize(16, 0);
        data
    };
    // The globals are BOF (20 bytes), BOUNDSHEET (13) and EOF (4); the sheet follows.
    let mut book = Vec::new();
    record(&mut book, 0x0809, &bof(0x0005));
    let mut bound = 37u32.to_le_bytes().to_vec();
    bound.extend([0, 0, 1, 0, b'S']);
    record(&mut book, 0x0085, &bound);
    record(&mut book, 0x000A, &[]);
    record(&mut book, 0x0809, &bof(0x0010));
    for &(row, column) in cells {
        let mut data: Vec<u8> = [row, column, 0].iter().flat_map(|n| n.to_le_bytes()).collect();
        data.extend(1f64.to_le_bytes());
        record(&mut book, 0x0203, &data);
    }
    record(&mut book, 0x000A, &[]);
    let mut file = cfb::create(path).unwrap();
    file.create_stream("Workbook").unwrap().write_all(&book).unwrap();
    file.flush().unwrap();
}

#[test]
fn an_xls_is_read_up_to_5_million_cells() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("a.xls");
    xls(&path, &[(0, 0), (1, 1)]);
    assert_eq!(read_spreadsheet(&path, None, 10).unwrap().rows, [["1", ""], ["", "1"]]);
    xls(&path, &[(0, 0), (65_535, 200)]);
    assert_eq!(read_spreadsheet(&path, None, 10).unwrap_err(), "This workbook is too large to preview.");
}

#[test]
fn the_main_window_never_leaves_tony() {
    let allowed = |url: &str| is_app_page(&url.parse().unwrap(), None);
    for own in ["tauri://localhost", "tauri://localhost/", "tauri://localhost/index.html", "http://tauri.localhost/"] {
        assert!(allowed(own), "{own}");
    }
    for other in ["tauri://localhost/other.md", "https://example.com/", "http://127.0.0.1:9/cart", "file:///etc/passwd"] {
        assert!(!allowed(other), "{other}");
    }
    let dev = "http://localhost:1420/".parse().unwrap();
    assert!(is_app_page(&"http://localhost:1420/".parse().unwrap(), Some(&dev)));
    assert!(!is_app_page(&"http://localhost:3000/".parse().unwrap(), Some(&dev)));
}
