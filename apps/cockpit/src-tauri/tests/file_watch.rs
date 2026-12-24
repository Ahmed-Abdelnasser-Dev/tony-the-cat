//! Watching folders for the explorer, editor and viewers.

use std::fs;
use std::path::Path;
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use tony_the_cat_desktop::file_watch::{FileWatches, MAX_FOLDERS};

fn watches() -> (FileWatches, Receiver<Vec<String>>) {
    let (tx, rx) = channel();
    let watches = FileWatches::new(move |paths| {
        let _ = tx.send(paths);
    });
    (watches, rx)
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn next(rx: &Receiver<Vec<String>>) -> Vec<String> {
    rx.recv_timeout(Duration::from_secs(5)).expect("a change is reported")
}

fn quiet(rx: &Receiver<Vec<String>>) {
    if let Ok(paths) = rx.recv_timeout(Duration::from_millis(800)) {
        panic!("nothing should be reported, got {paths:?}");
    }
}

/// Makes `out` go away without its watch being told. Linux says nothing about a renamed parent.
/// Windows says nothing about the folder itself, and refuses to rename the parent of a watched one.
fn move_away_unheard(out: &Path, to: &Path) {
    let renamed = if cfg!(windows) { out } else { out.parent().unwrap() };
    fs::rename(renamed, to).unwrap();
}

#[test]
fn changes_in_a_watched_folder_are_collected_into_one_report() {
    let dir = tempfile::tempdir().unwrap();
    let (watches, rx) = watches();
    assert_eq!(watches.watch(&text(dir.path())), Ok(true));

    let start = Instant::now();
    for n in 0..5 {
        fs::write(dir.path().join(format!("{n}.txt")), "x").unwrap();
    }

    assert_eq!(next(&rx), vec![text(dir.path())]);
    assert!(start.elapsed() >= Duration::from_millis(200));
    quiet(&rx);
}

#[test]
fn folders_inside_a_watched_folder_are_not_watched() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join("sub")).unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(dir.path())).unwrap();

    fs::write(dir.path().join("sub/inside.txt"), "x").unwrap();

    quiet(&rx);
}

#[test]
fn a_file_is_reported_when_saved_by_rename_but_not_for_its_neighbours() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("a.txt");
    fs::write(&file, "one").unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&file)).unwrap();

    fs::write(dir.path().join("b.txt"), "other").unwrap();
    quiet(&rx);

    fs::write(dir.path().join("a.tmp"), "two").unwrap();
    fs::rename(dir.path().join("a.tmp"), &file).unwrap();
    assert_eq!(next(&rx), vec![text(&file)]);
}

#[cfg(unix)]
#[test]
fn a_link_is_reported_when_the_file_behind_it_changes() {
    let dir = tempfile::tempdir().unwrap();
    let far = tempfile::tempdir().unwrap();
    let real = far.path().join("real.txt");
    fs::write(&real, "one").unwrap();
    let link = dir.path().join("link.txt");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&link)).unwrap();

    fs::write(&real, "two").unwrap();

    assert_eq!(next(&rx), vec![text(&link)]);
}

#[test]
fn a_storm_is_reported_at_most_twice_a_second() {
    let dir = tempfile::tempdir().unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(dir.path())).unwrap();

    let start = Instant::now();
    let mut n = 0;
    while start.elapsed() < Duration::from_millis(1800) {
        fs::write(dir.path().join(format!("{}.o", n % 50)), "x").unwrap();
        n += 1;
    }
    let reports = rx.try_iter().count();

    assert!((2..=4).contains(&reports), "{reports} reports");
}

#[test]
fn a_path_is_watched_until_its_last_watcher_leaves() {
    let dir = tempfile::tempdir().unwrap();
    let path = text(dir.path());
    let (watches, rx) = watches();
    watches.watch(&path).unwrap();
    watches.watch(&path).unwrap();

    watches.unwatch(&path);
    fs::write(dir.path().join("a"), "x").unwrap();
    assert_eq!(next(&rx), vec![path.clone()]);

    watches.unwatch(&path);
    fs::write(dir.path().join("b"), "x").unwrap();
    quiet(&rx);
}

#[test]
fn a_removed_folder_is_reported_and_watched_again_when_it_is_back() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("out");
    let file = out.join("a.txt");
    fs::create_dir(&out).unwrap();
    fs::write(&file, "one").unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&out)).unwrap();
    watches.watch(&text(&file)).unwrap();

    fs::remove_dir_all(&out).unwrap();
    let mut gone = next(&rx);
    gone.sort();
    assert_eq!(gone, vec![text(&out), text(&file)]);
    quiet(&rx);

    fs::create_dir(&out).unwrap();
    fs::write(&file, "two").unwrap();
    assert!(next(&rx).contains(&text(&file)));

    std::thread::sleep(Duration::from_millis(600));
    rx.try_iter().count();
    fs::write(&file, "three").unwrap();
    assert!(next(&rx).contains(&text(&file)));
}

#[test]
fn a_renamed_folder_is_reported_and_no_longer_followed() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("out");
    fs::create_dir(&out).unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&out)).unwrap();

    fs::rename(&out, dir.path().join("moved")).unwrap();
    // Windows does not tell: it is found out on the next check.
    #[cfg(windows)]
    watches.check();
    assert_eq!(next(&rx), vec![text(&out)]);
    fs::write(dir.path().join("moved/a"), "x").unwrap();
    quiet(&rx);
}

#[test]
fn no_more_folders_are_watched_than_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let (watches, _rx) = watches();
    let folders: Vec<_> = (0..=MAX_FOLDERS).map(|n| dir.path().join(n.to_string())).collect();
    for folder in &folders {
        fs::create_dir(folder).unwrap();
    }
    for folder in &folders[..MAX_FOLDERS] {
        assert_eq!(watches.watch(&text(folder)), Ok(true));
    }

    assert!(watches.watch(&text(&folders[MAX_FOLDERS])).is_err());
    watches.unwatch(&text(&folders[0]));
    assert_eq!(watches.watch(&text(&folders[MAX_FOLDERS])), Ok(true));
}

#[test]
fn clearing_stops_every_watch() {
    let dir = tempfile::tempdir().unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(dir.path())).unwrap();

    watches.clear();
    fs::write(dir.path().join("a"), "x").unwrap();

    quiet(&rx);
}

#[test]
fn a_folder_that_went_unheard_is_found_out_on_a_check() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("parent").join("out");
    fs::create_dir_all(&out).unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&out)).unwrap();

    move_away_unheard(&out, &dir.path().join("moved"));
    quiet(&rx);
    watches.check();
    assert_eq!(next(&rx), vec![text(&out)]);

    // And followed again once something is there.
    fs::create_dir_all(&out).unwrap();
    assert_eq!(next(&rx), vec![text(&out)]);
    fs::write(out.join("a"), "x").unwrap();
    assert_eq!(next(&rx), vec![text(&out)]);
}

#[test]
fn any_change_also_finds_out_a_folder_that_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("parent").join("out");
    let other = dir.path().join("other");
    fs::create_dir_all(&out).unwrap();
    fs::create_dir(&other).unwrap();
    let (watches, rx) = watches();
    watches.watch(&text(&out)).unwrap();
    watches.watch(&text(&other)).unwrap();

    move_away_unheard(&out, &dir.path().join("moved"));
    fs::write(other.join("a"), "x").unwrap();

    let mut seen = next(&rx);
    if !seen.contains(&text(&out)) {
        seen.extend(next(&rx));
    }
    assert!(seen.contains(&text(&out)), "got {seen:?}");
}
