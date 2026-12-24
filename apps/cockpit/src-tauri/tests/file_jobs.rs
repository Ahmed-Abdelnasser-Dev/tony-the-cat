use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::{Duration, Instant, UNIX_EPOCH};

use tempfile::tempdir;
use tony_the_cat_desktop::file_jobs::{JobEvent, JobState, Jobs, run_job};
use tony_the_cat_desktop::file_ops::{JobKind, Stop, Watch, run};

const MIB: usize = 1024 * 1024;

fn events(kind: JobKind, sources: &[PathBuf], dest: Option<&Path>, cancel: bool) -> Vec<(Instant, JobEvent)> {
    let cancel = AtomicBool::new(cancel);
    let mut seen = Vec::new();
    run_job("job1", kind, sources, dest, &cancel, &mut |e| seen.push((Instant::now(), e)));
    seen
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// Cancels, or looks at the folder, as soon as a part of a file has arrived.
struct AtFirstChunk<F: FnMut()> {
    then: F,
    cancel: bool,
    copied: u64,
    landed: Vec<PathBuf>,
    done: usize,
}

impl<F: FnMut()> AtFirstChunk<F> {
    fn new(cancel: bool, then: F) -> Self {
        Self { then, cancel, copied: 0, landed: Vec::new(), done: 0 }
    }
}

impl<F: FnMut()> Watch for AtFirstChunk<F> {
    fn cancelled(&self) -> bool {
        self.cancel && self.copied > 0
    }
    fn copied(&mut self, bytes: u64) {
        if self.copied == 0 {
            (self.then)();
        }
        self.copied += bytes;
    }
    fn landed(&mut self, path: &Path) {
        self.landed.push(path.to_path_buf());
    }
    fn item_done(&mut self) {
        self.done += 1;
    }
}

fn tree(root: &Path) -> (PathBuf, PathBuf) {
    let (tree, dest) = (root.join("tree"), root.join("dest"));
    fs::create_dir_all(tree.join("sub")).unwrap();
    fs::create_dir(&dest).unwrap();
    fs::write(tree.join("sub/big.bin"), vec![7u8; 3 * MIB]).unwrap();
    (tree, dest)
}

#[test]
fn a_job_counts_first_and_ends_with_one_final_event() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let note = dir.path().join("note.txt");
    fs::write(&note, "hello").unwrap();

    let seen = events(JobKind::Copy, &[tree, note], Some(&dest), false);

    let first = &seen.first().unwrap().1;
    assert_eq!((first.state, first.items_done, first.items_total), (JobState::Running, 0, 2));
    let last = &seen.last().unwrap().1;
    assert_eq!(last.state, JobState::Done);
    assert_eq!((last.items_done, last.items_total), (2, 2));
    assert_eq!((last.bytes_done, last.bytes_total), (3 * MIB as u64 + 5, 3 * MIB as u64 + 5));
    assert_eq!(last.results, [dest.join("tree"), dest.join("note.txt")].map(|p| p.to_string_lossy().into_owned()));
    assert_eq!(last.error, None);
    assert_eq!(seen.iter().filter(|(_, e)| e.state != JobState::Running).count(), 1);
    assert!(seen.iter().all(|(_, e)| e.id == "job1" && (e.state != JobState::Running || e.results.is_empty())));
}

#[test]
fn running_events_come_at_most_ten_times_a_second() {
    let dir = tempdir().unwrap();
    let (from, dest) = (dir.path().join("many"), dir.path().join("dest"));
    fs::create_dir(&from).unwrap();
    fs::create_dir(&dest).unwrap();
    for i in 0..30_000 {
        fs::write(from.join(format!("{i}")), "x").unwrap();
    }
    let seen = events(JobKind::Copy, &[from], Some(&dest), false);
    let running: Vec<Instant> =
        seen.iter().filter(|(_, e)| e.state == JobState::Running).map(|(at, _)| *at).collect();
    assert!(running.len() > 1, "expected progress events, got {}", running.len());
    for pair in running.windows(2) {
        assert!(pair[1] - pair[0] >= Duration::from_millis(95), "{:?}", pair[1] - pair[0]);
    }
}

#[test]
fn a_job_cancelled_while_counting_copies_nothing() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let seen = events(JobKind::Copy, &[tree], Some(&dest), true);
    let last = &seen.last().unwrap().1;
    assert_eq!(last.state, JobState::Cancelled);
    assert!(last.results.is_empty());
    assert_eq!(names(&dest), [""; 0]);
}

#[test]
fn cancel_inside_a_large_file_takes_that_item_back_and_keeps_finished_ones() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    // An empty file has no chunk, so it is finished before the cancel.
    let small = dir.path().join("small.txt");
    fs::write(&small, "").unwrap();

    let mut watch = AtFirstChunk::new(true, || {});
    let stopped = run(JobKind::Copy, &[small, tree], Some(&dest), "t", &mut watch);

    assert!(matches!(stopped, Err(Stop::Cancelled)));
    assert_eq!(watch.done, 1);
    assert_eq!(watch.landed, [dest.join("small.txt")]);
    assert!(watch.copied < 3 * MIB as u64, "stopped mid-file, copied {}", watch.copied);
    assert_eq!(names(&dest), ["small.txt"]);
}

#[test]
fn an_item_is_built_under_a_hidden_name_and_never_overwrites_a_newcomer() {
    let dir = tempdir().unwrap();
    let dest = dir.path().join("dest");
    fs::create_dir(&dest).unwrap();
    let big = dir.path().join("big.bin");
    fs::write(&big, vec![1u8; 2 * MIB]).unwrap();

    let (mut during, at) = (Vec::new(), dest.clone());
    let mut watch = AtFirstChunk::new(false, || {
        during = names(&at);
        fs::write(at.join("big.bin"), "someone else").unwrap();
    });
    run(JobKind::Copy, &[big], Some(&dest), "t", &mut watch).ok().unwrap();
    drop(watch);

    assert_eq!(during, [".big.bin.tony-t.tmp"]);
    assert_eq!(fs::read_to_string(dest.join("big.bin")).unwrap(), "someone else");
    assert_eq!(names(&dest), ["big copy.bin", "big.bin"]);
}

#[test]
fn a_name_as_long_as_the_disk_allows_can_be_copied() {
    let dir = tempdir().unwrap();
    let dest = dir.path().join("dest");
    fs::create_dir(&dest).unwrap();
    let long = dir.path().join(format!("{}.txt", "é".repeat(125)));
    fs::write(&long, "x").unwrap();
    let seen = events(JobKind::Copy, std::slice::from_ref(&long), Some(&dest), false);
    assert_eq!(seen.last().unwrap().1.state, JobState::Done, "{:?}", seen.last().unwrap().1.error);
}

#[cfg(unix)]
#[test]
fn a_failed_job_names_the_item_and_leaves_no_part_of_it() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let good = dir.path().join("good.txt");
    fs::write(&good, "x").unwrap();
    let _socket = std::os::unix::net::UnixListener::bind(tree.join("live.sock")).unwrap();

    let seen = events(JobKind::Copy, &[good, tree], Some(&dest), false);

    let last = &seen.last().unwrap().1;
    assert_eq!((last.state, last.items_done, last.items_total), (JobState::Failed, 1, 2));
    assert!(last.error.as_ref().unwrap().contains("live.sock"), "{:?}", last.error);
    assert_eq!(last.results, [dest.join("good.txt").to_string_lossy()]);
    assert_eq!(names(&dest), ["good.txt"]);
}

#[cfg(unix)]
#[test]
fn copying_keeps_permissions_and_modified_time() {
    use std::os::unix::fs::PermissionsExt as _;
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let long_ago = UNIX_EPOCH + Duration::from_secs(1_000_000);
    for path in [tree.join("sub/big.bin"), tree.join("sub")] {
        fs::File::open(&path).unwrap().set_modified(long_ago).unwrap();
    }
    // Read only, as in a Go module cache.
    fs::set_permissions(tree.join("sub/big.bin"), fs::Permissions::from_mode(0o400)).unwrap();
    fs::set_permissions(tree.join("sub"), fs::Permissions::from_mode(0o500)).unwrap();

    let seen = events(JobKind::Copy, std::slice::from_ref(&tree), Some(&dest), false);
    assert_eq!(seen.last().unwrap().1.state, JobState::Done);

    for (path, mode) in [("tree/sub/big.bin", 0o400), ("tree/sub", 0o500)] {
        let meta = fs::metadata(dest.join(path)).unwrap();
        assert_eq!((meta.permissions().mode() & 0o777, meta.modified().unwrap()), (mode, long_ago), "{path}");
    }
    for locked in [tree.join("sub"), dest.join("tree/sub")] {
        fs::set_permissions(locked, fs::Permissions::from_mode(0o700)).unwrap();
    }
}

#[cfg(unix)]
#[test]
fn a_cancelled_copy_of_a_read_only_folder_leaves_nothing() {
    use std::os::unix::fs::PermissionsExt as _;
    let dir = tempdir().unwrap();
    let (locked, big, dest) = (dir.path().join("t/a"), dir.path().join("t/z"), dir.path().join("dest"));
    fs::create_dir_all(&locked).unwrap();
    fs::create_dir(&dest).unwrap();
    fs::write(locked.join("empty"), "").unwrap();
    fs::write(&big, vec![0u8; 2 * MIB]).unwrap();
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o500)).unwrap();

    // Folder entries come in any order; either way the locked one must not stay behind.
    let mut watch = AtFirstChunk::new(true, || {});
    let stopped = run(JobKind::Copy, &[dir.path().join("t")], Some(&dest), "t", &mut watch);
    assert!(matches!(stopped, Err(Stop::Cancelled)));
    assert_eq!(names(&dest), [""; 0]);
    fs::set_permissions(&locked, fs::Permissions::from_mode(0o700)).unwrap();
}

/// A folder on another disk than `here`. Says so when there is none, past the test capture.
#[cfg(unix)]
fn other_disk(here: &Path) -> Option<tempfile::TempDir> {
    use std::io::Write as _;
    use std::os::unix::fs::MetadataExt as _;
    let other = tempfile::tempdir_in(env!("CARGO_TARGET_TMPDIR")).unwrap();
    let dev = |path: &Path| fs::metadata(path).unwrap().dev();
    if dev(here) == dev(other.path()) {
        let _ = writeln!(std::io::stderr(), "SKIPPED a cross-disk test: one disk holds both folders");
        return None;
    }
    Some(other)
}

#[cfg(unix)]
#[test]
fn a_move_to_another_disk_removes_the_original_only_when_the_copy_is_complete() {
    let dir = tempdir().unwrap();
    let Some(other) = other_disk(dir.path()) else { return };
    let (tree, _) = tree(dir.path());

    let mut watch = AtFirstChunk::new(true, || {});
    let stopped = run(JobKind::Move, std::slice::from_ref(&tree), Some(other.path()), "t", &mut watch);
    assert!(matches!(stopped, Err(Stop::Cancelled)));
    assert_eq!(fs::metadata(tree.join("sub/big.bin")).unwrap().len(), 3 * MIB as u64);
    assert_eq!(names(other.path()), [""; 0]);

    let seen = events(JobKind::Move, std::slice::from_ref(&tree), Some(other.path()), false);
    let last = &seen.last().unwrap().1;
    assert_eq!((last.state, last.bytes_done, last.bytes_total), (JobState::Done, 3 * MIB as u64, 3 * MIB as u64));
    assert!(!tree.exists());
    assert_eq!(names(other.path()), ["tree"]);
}

#[cfg(unix)]
#[test]
fn a_move_that_cannot_remove_all_of_the_source_says_the_copy_is_whole() {
    use std::os::unix::fs::PermissionsExt as _;
    let dir = tempdir().unwrap();
    let Some(other) = other_disk(dir.path()) else { return };
    let (tree, _) = tree(dir.path());
    fs::set_permissions(tree.join("sub"), fs::Permissions::from_mode(0o500)).unwrap();

    let seen = events(JobKind::Move, std::slice::from_ref(&tree), Some(other.path()), false);

    let last = &seen.last().unwrap().1;
    let target = other.path().join("tree");
    assert_eq!((last.state, last.items_done), (JobState::Failed, 0));
    let error = last.error.as_ref().unwrap();
    assert!(error.contains(&format!("The full copy is at {}", target.display())), "{error}");
    assert_eq!(last.results, [target.to_string_lossy()]);
    assert_eq!(fs::metadata(target.join("sub/big.bin")).unwrap().len(), 3 * MIB as u64);
    for locked in [tree.join("sub"), target.join("sub")] {
        fs::set_permissions(locked, fs::Permissions::from_mode(0o700)).unwrap();
    }
}

#[cfg(unix)]
#[test]
fn what_is_being_copied_is_private_until_it_is_complete() {
    use std::os::unix::fs::PermissionsExt as _;
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    for (path, bits) in [(tree.clone(), 0o755), (tree.join("sub"), 0o755), (tree.join("sub/big.bin"), 0o644)] {
        fs::set_permissions(path, fs::Permissions::from_mode(bits)).unwrap();
    }

    let mut during = Vec::new();
    let temp = dest.join(".tree.tony-t.tmp");
    let mut watch = AtFirstChunk::new(false, || {
        during = ["", "sub", "sub/big.bin"].map(|p| mode(&temp.join(p))).to_vec();
    });
    run(JobKind::Copy, &[tree], Some(&dest), "t", &mut watch).ok().unwrap();
    drop(watch);

    assert_eq!(during, [0o700, 0o700, 0o600]);
    assert_eq!(["tree", "tree/sub", "tree/sub/big.bin"].map(|p| mode(&dest.join(p))), [0o755, 0o755, 0o644]);
}

/// The events of a job, as they arrive from its thread.
fn started(
    jobs: &Jobs,
    sources: Vec<PathBuf>,
    dest: PathBuf,
    mut first: impl FnMut() + Send + 'static,
) -> (String, std::sync::mpsc::Receiver<JobEvent>) {
    let (send, events) = std::sync::mpsc::channel();
    let mut calls = 0;
    let id = jobs
        .start(JobKind::Copy, sources, Some(dest), move |event| {
            calls += 1;
            if calls == 1 {
                first();
            }
            let _ = send.send(event);
        })
        .unwrap();
    (id, events)
}

fn last_of(events: &std::sync::mpsc::Receiver<JobEvent>) -> JobEvent {
    loop {
        let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
        if event.state != JobState::Running {
            return event;
        }
    }
}

fn forgotten(jobs: &Jobs, id: &str) -> bool {
    let until = Instant::now() + Duration::from_secs(5);
    while jobs.cancel(id) {
        if Instant::now() > until {
            return false;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    true
}

#[test]
fn a_started_job_can_be_cancelled_and_then_leaves_the_registry() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let jobs = Jobs::default();
    let (go, wait) = std::sync::mpsc::channel::<()>();
    let (id, events) = started(&jobs, vec![tree], dest.clone(), move || {
        let _ = wait.recv();
    });

    assert!(jobs.cancel(&id));
    go.send(()).unwrap();

    let last = last_of(&events);
    assert_eq!((last.id.as_str(), last.state), (id.as_str(), JobState::Cancelled));
    assert!(forgotten(&jobs, &id));
    assert_eq!(names(&dest), [""; 0]);
}

#[test]
fn a_job_that_panics_still_ends_as_failed_and_leaves_the_registry() {
    let dir = tempdir().unwrap();
    let (tree, dest) = tree(dir.path());
    let jobs = Jobs::default();
    let (id, events) = started(&jobs, vec![tree], dest, || panic!("boom"));

    let last = last_of(&events);
    assert_eq!(last.state, JobState::Failed);
    assert!(last.error.as_ref().unwrap().contains("boom"), "{:?}", last.error);
    assert!(forgotten(&jobs, &id));
}

#[test]
fn a_trash_job_that_cannot_find_an_item_fails() {
    let dir = tempdir().unwrap();
    let seen = events(JobKind::Trash, &[dir.path().join("gone.txt")], None, false);
    let last = &seen.last().unwrap().1;
    assert_eq!(last.state, JobState::Failed);
    assert!(last.error.as_ref().unwrap().contains("gone.txt"), "{:?}", last.error);
}

#[test]
fn only_the_temporary_copies_of_running_jobs_are_left_out_of_listings() {
    let dir = tempdir().unwrap();
    let source = dir.path().join("a.txt");
    fs::write(&source, "x").unwrap();
    let dest = dir.path().join("out");
    fs::create_dir(&dest).unwrap();
    let jobs = Jobs::default();
    let (seen, first) = std::sync::mpsc::channel();
    let (release, held) = std::sync::mpsc::channel::<()>();
    let id = jobs
        .start(JobKind::Copy, vec![source], Some(dest), move |_| {
            let _ = seen.send(());
            let _ = held.recv_timeout(Duration::from_secs(5));
        })
        .unwrap();
    first.recv_timeout(Duration::from_secs(5)).unwrap();

    assert!(jobs.is_temporary_copy(&format!(".a.txt.tony-{id}.tmp")));
    // A user's own files, and what a crash left behind.
    for name in [
        format!("a.txt.tony-{id}.tmp"),
        format!(".a.txt.tony-{id}.tmp.bak"),
        ".a.txt.tony-0123456789abcdef0123456789abcdef.tmp".to_string(),
        ".notes.tony-mine.tmp".to_string(),
    ] {
        assert!(!jobs.is_temporary_copy(&name), "{name}");
    }
    drop(release);
}
