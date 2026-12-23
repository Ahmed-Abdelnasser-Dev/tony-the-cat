use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use tempfile::tempdir;
use tony_the_cat_desktop::cockpit::list_directory;
use tony_the_cat_desktop::file_jobs::{JobState, run_job};
use tony_the_cat_desktop::file_ops::{
    JobKind, MAX_BINARY_FILE_BYTES, cell_text, create_dir, create_file, mime_for_path, read_binary_file, rename_path,
};
use tony_the_cat_desktop::media_stream::MediaRegistry;
use tony_the_cat_desktop::navigation::is_app_page;

/// Runs a job to its end: the new paths, or why it failed.
fn job(kind: JobKind, sources: &[PathBuf], dest: &Path) -> Result<Vec<String>, String> {
    let mut last = None;
    run_job("test", kind, sources, Some(dest), &AtomicBool::new(false), &mut |e| last = Some(e));
    let last = last.unwrap();
    match last.state {
        JobState::Done => Ok(last.results),
        _ => Err(last.error.unwrap_or_default()),
    }
}

fn copy_paths(sources: &[PathBuf], dest: &Path) -> Result<Vec<String>, String> {
    job(JobKind::Copy, sources, dest)
}

fn move_paths(sources: &[PathBuf], dest: &Path) -> Result<Vec<String>, String> {
    job(JobKind::Move, sources, dest)
}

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
