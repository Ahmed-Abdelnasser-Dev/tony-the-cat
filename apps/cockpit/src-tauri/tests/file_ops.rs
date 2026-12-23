use std::fs;
use std::io::Write as _;

use tempfile::tempdir;
use tony_the_cat_desktop::cockpit::list_directory;
use tony_the_cat_desktop::file_ops::{
    MAX_BINARY_FILE_BYTES, copy_paths, create_dir, create_file, move_paths, read_binary_file,
    rename_path,
};
use tony_the_cat_desktop::media_stream::{MediaRegistry, handle_media_request};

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

    let res = read_binary_file(&small, None).unwrap();
    assert_eq!(res.size_bytes, 8);
    assert_eq!(res.mime_hint, "image/png");
    assert!(!res.data_b64.is_empty());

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
fn media_registry_authorizes_serves_range_rejects_unauthorized_and_revokes() {
    let dir = tempdir().unwrap();
    let media = dir.path().join("clip.mp4");
    fs::write(&media, b"0123456789abcdefghij").unwrap();

    let registry = MediaRegistry::new();
    let token = registry.authorize(media.clone()).unwrap();

    // Range request: bytes=0-9 -> 206 Partial Content
    let req = tauri::http::Request::builder()
        .uri(format!("tonyfile://localhost/{token}"))
        .header("Range", "bytes=0-9")
        .body(Vec::new())
        .unwrap();
    let resp = handle_media_request(&registry, &req);
    assert_eq!(resp.status(), tauri::http::StatusCode::PARTIAL_CONTENT);
    assert_eq!(
        resp.headers().get("content-range").unwrap().to_str().unwrap(),
        "bytes 0-9/20"
    );
    assert_eq!(
        resp.headers().get("content-type").unwrap().to_str().unwrap(),
        "video/mp4"
    );
    assert_eq!(resp.body().as_slice(), b"0123456789");

    // Full request without Range -> 200 OK
    let full_req = tauri::http::Request::builder()
        .uri(format!("tonyfile://localhost/{token}"))
        .body(Vec::new())
        .unwrap();
    let full_resp = handle_media_request(&registry, &full_req);
    assert_eq!(full_resp.status(), tauri::http::StatusCode::OK);
    assert_eq!(full_resp.body().as_slice(), b"0123456789abcdefghij");

    // Unauthorized token -> 403 Forbidden
    let bad_req = tauri::http::Request::builder()
        .uri("tonyfile://localhost/not-a-real-token")
        .body(Vec::new())
        .unwrap();
    let bad_resp = handle_media_request(&registry, &bad_req);
    assert_eq!(bad_resp.status(), tauri::http::StatusCode::FORBIDDEN);

    // Revoke token -> subsequent requests return 403 Forbidden
    assert!(registry.revoke(&token));
    let revoked_resp = handle_media_request(&registry, &req);
    assert_eq!(revoked_resp.status(), tauri::http::StatusCode::FORBIDDEN);
}
