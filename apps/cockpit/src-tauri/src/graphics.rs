//! Decides whether WebKit draws with the graphics card.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::browser_store::app_data_dir;

/// WebKit draws without the graphics card when this is "1".
const DISABLE_VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
/// How long something new must stay up before it counts as working.
const SETTLE: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Choice {
    #[default]
    Auto,
    Off,
}

/// A process, told apart from a later one that got the same id.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Process {
    pid: u32,
    /// Clock ticks from the start of the computer to the start of the process.
    started: u64,
}

impl Process {
    fn current() -> Self {
        let pid = std::process::id();
        Self { pid, started: started_at(pid).unwrap_or_default() }
    }

    fn is_running(&self) -> bool {
        started_at(self.pid) == Some(self.started)
    }
}

/// From `/proc`: only Linux ever uses this file.
fn started_at(pid: u32) -> Option<u64> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    // The name, in brackets, may hold spaces. The start time is the 20th field after it.
    stat.rsplit_once(')')?.1.split_whitespace().nth(19)?.parse().ok()
}

/// `graphics.json` in Tony's config folder.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub choice: Choice,
    /// The Tony whose start with the graphics card has not settled yet. If it no longer runs at
    /// the next start, it crashed or was killed.
    pub starting: Option<Process>,
    pub failed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// WebKit decides, or the user did with their own variable.
    Untouched,
    On,
    Off,
}

/// `needs_care`: Wayland with NVIDIA, where WebKit's graphics path has crashed or stayed blank.
/// `crashed`: the last start with the graphics card never settled.
#[must_use]
pub fn choose(needs_care: bool, user_set_env: bool, saved: &Saved, crashed: bool) -> Mode {
    if !needs_care || user_set_env {
        Mode::Untouched
    } else if saved.choice == Choice::Off || saved.failed || crashed {
        Mode::Off
    } else {
        Mode::On
    }
}

fn load(path: &Path) -> Saved {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save(path: &Path, saved: &Saved) {
    let written = serde_json::to_vec_pretty(saved)
        .map_err(std::io::Error::other)
        .and_then(|json| write_whole(path, &json));
    if let Err(e) = written {
        eprintln!("tony: could not save {}: {e}", path.display());
    }
}

/// Through a temporary file, so a crash never leaves half a file.
fn write_whole(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}

fn update(path: &Path, change: impl FnOnce(&mut Saved)) {
    let mut saved = load(path);
    change(&mut saved);
    save(path, &saved);
}

/// Picks the mode for this run and notes it, so that a crash is noticed at the next start.
fn start(
    path: &Path,
    needs_care: bool,
    user_set_env: bool,
    me: Process,
    is_running: impl Fn(&Process) -> bool,
) -> Mode {
    let saved = load(path);
    // Another Tony that is still starting is not a failure.
    let crashed = saved.starting.is_some_and(|p| !is_running(&p));
    let mode = choose(needs_care, user_set_env, &saved, crashed);
    if mode == Mode::On {
        save(path, &Saved { starting: Some(me), ..saved });
    } else if mode == Mode::Off && crashed {
        save(path, &Saved { starting: None, failed: true, ..saved });
    }
    mode
}

/// This start worked. A note from another Tony stays.
fn finish(path: &Path, me: Process) {
    update(path, |s| {
        if s.starting == Some(me) {
            s.starting = None;
        }
    });
}

/// A window that never drew anything was closed because it was blank, so the note stays.
fn close(path: &Path, me: Process, drew: bool) {
    if drew {
        finish(path, me);
    }
}

/// The main window is lost when its page crashes. A web page may crash for its own reasons, so
/// that counts only while the first one settles.
fn crash_counts(main_window: bool, settling: bool) -> bool {
    main_window || settling
}

fn set_choice(path: &Path, on: bool) {
    update(path, |s| {
        s.choice = if on { Choice::Auto } else { Choice::Off };
        s.failed = false;
    });
}

/// Counts what is still settling: the start itself, and the first web page of a run.
#[derive(Default)]
struct Watch(Mutex<usize>);

impl Watch {
    fn begin(&self) {
        *self.count() += 1;
    }

    /// Returns true when this was the last one.
    fn end(&self) -> bool {
        let mut count = self.count();
        let last = *count == 1;
        *count = count.saturating_sub(1);
        last
    }

    fn is_settling(&self) -> bool {
        *self.count() > 0
    }

    fn count(&self) -> MutexGuard<'_, usize> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct Run {
    path: PathBuf,
    me: Process,
    mode: Mode,
    /// Whether the choice is Tony's to make on this machine.
    available: bool,
}

static RUN: OnceLock<Run> = OnceLock::new();
static WATCH: Watch = Watch(Mutex::new(0));
static WINDOW_SETTLED: AtomicBool = AtomicBool::new(false);
static WINDOW_DREW: AtomicBool = AtomicBool::new(false);
static PAGE_OPENED: AtomicBool = AtomicBool::new(false);

/// Call this first thing in `main`, before any other thread exists.
pub fn apply_at_startup() {
    let needs_care = cfg!(target_os = "linux")
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
        && Path::new("/proc/driver/nvidia/version").exists();
    let user_set_env = std::env::var_os(DISABLE_VAR).is_some();
    let path = app_data_dir(None).join("graphics.json");
    let me = Process::current();
    let mode = start(&path, needs_care, user_set_env, me, Process::is_running);
    match mode {
        Mode::On => WATCH.begin(),
        // SAFETY: no other thread is running yet.
        Mode::Off => unsafe { std::env::set_var(DISABLE_VAR, "1") },
        Mode::Untouched => {}
    }
    let _ = RUN.set(Run { path, me, mode, available: needs_care && !user_set_env });
}

fn using_card() -> Option<&'static Run> {
    RUN.get().filter(|run| run.mode == Mode::On)
}

fn settled(run: &Run) {
    if WATCH.end() {
        finish(&run.path, run.me);
    }
}

/// The window has drawn its first frames.
#[tauri::command]
pub fn graphics_drew() {
    WINDOW_DREW.store(true, Ordering::SeqCst);
}

/// The window has drawn and stayed up for a while.
#[tauri::command]
pub fn graphics_ready() {
    if let Some(run) = using_card()
        && !WINDOW_SETTLED.swap(true, Ordering::SeqCst)
    {
        settled(run);
    }
}

/// Web pages are where the known crashes happened, so the first one of a run is watched too.
pub fn watch_first_page() {
    let Some(run) = using_card() else { return };
    if PAGE_OPENED.swap(true, Ordering::SeqCst) {
        return;
    }
    WATCH.begin();
    update(&run.path, |s| s.starting = Some(run.me));
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SETTLE).await;
        settled(run);
    });
}

/// Tony was closed normally, however early.
pub fn closed_normally() {
    if let Some(run) = using_card() {
        close(&run.path, run.me, WINDOW_DREW.load(Ordering::SeqCst));
    }
}

/// A web view's process crashed. If that may be the card's doing, the next start does without it.
pub fn page_crashed(main_window: bool) {
    if let Some(run) = using_card()
        && crash_counts(main_window, WATCH.is_settling())
    {
        update(&run.path, |s| {
            s.starting = None;
            s.failed = true;
        });
    }
}

/// Calls [`page_crashed`] when this web view's process crashes.
#[cfg(target_os = "linux")]
pub fn watch_for_crash(view: &webkit2gtk::WebView, main_window: bool) {
    use webkit2gtk::{WebProcessTerminationReason, WebViewExt};
    view.connect_web_process_terminated(move |_, reason| {
        if reason == WebProcessTerminationReason::Crashed {
            page_crashed(main_window);
        }
    });
}

#[derive(Debug, Serialize)]
pub struct GraphicsState {
    available: bool,
    on: bool,
    failed: bool,
}

/// What the next start will do. Only `available` where Tony makes the choice.
#[tauri::command]
#[must_use]
pub fn get_graphics() -> GraphicsState {
    let Some(run) = RUN.get().filter(|run| run.available) else {
        return GraphicsState { available: false, on: false, failed: false };
    };
    let saved = load(&run.path);
    GraphicsState {
        available: true,
        on: saved.choice == Choice::Auto && !saved.failed,
        failed: saved.failed,
    }
}

#[tauri::command]
pub fn set_graphics(on: bool) {
    if let Some(run) = RUN.get() {
        set_choice(&run.path, on);
    }
}

/// Variables that programs in a terminal must not inherit from Tony. A value the user set
/// themselves is theirs, so it is passed on.
#[must_use]
pub fn env_to_hide() -> Vec<String> {
    hidden_env(RUN.get().is_some_and(|run| run.mode == Mode::Off))
}

fn hidden_env(set_by_tony: bool) -> Vec<String> {
    if set_by_tony { vec![DISABLE_VAR.to_string()] } else { Vec::new() }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CLEAN: Saved = Saved { choice: Choice::Auto, starting: None, failed: false };
    const FIRST: Process = Process { pid: 10, started: 1 };
    const SECOND: Process = Process { pid: 20, started: 2 };

    #[test]
    fn other_machines_are_left_alone() {
        assert_eq!(choose(false, false, &CLEAN, false), Mode::Untouched);
        assert_eq!(choose(false, false, &Saved { failed: true, ..CLEAN }, true), Mode::Untouched);
    }

    #[test]
    fn the_users_own_variable_always_wins() {
        for (saved, crashed) in [(CLEAN, false), (CLEAN, true), (Saved { choice: Choice::Off, ..CLEAN }, false)] {
            assert_eq!(choose(true, true, &saved, crashed), Mode::Untouched);
        }
    }

    #[test]
    fn the_card_is_used_until_something_goes_wrong() {
        assert_eq!(choose(true, false, &CLEAN, false), Mode::On);
        assert_eq!(choose(true, false, &CLEAN, true), Mode::Off);
        assert_eq!(choose(true, false, &Saved { failed: true, ..CLEAN }, false), Mode::Off);
        assert_eq!(choose(true, false, &Saved { choice: Choice::Off, ..CLEAN }, false), Mode::Off);
    }

    fn file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("made/by/tony/graphics.json");
        (dir, path)
    }

    fn start_alone(path: &Path, me: Process) -> Mode {
        start(path, true, false, me, |_| false)
    }

    #[test]
    fn a_missing_or_damaged_file_is_a_clean_start() {
        let (_dir, path) = file();
        assert_eq!(load(&path), CLEAN);
        save(&path, &Saved { failed: true, ..CLEAN });
        assert!(load(&path).failed);
        std::fs::write(&path, "{ not json").unwrap();
        assert_eq!(load(&path), CLEAN);
    }

    #[test]
    fn a_start_that_never_finished_turns_the_card_off_for_good() {
        let (_dir, path) = file();
        assert_eq!(start_alone(&path, FIRST), Mode::On);
        assert_eq!(load(&path).starting, Some(FIRST), "noted before the window opens");
        // Tony crashed here.
        assert_eq!(start_alone(&path, SECOND), Mode::Off);
        assert_eq!(load(&path), Saved { failed: true, ..CLEAN });
        assert_eq!(start_alone(&path, FIRST), Mode::Off);
    }

    #[test]
    fn a_finished_start_keeps_the_card() {
        let (_dir, path) = file();
        start_alone(&path, FIRST);
        finish(&path, FIRST);
        assert_eq!(start_alone(&path, SECOND), Mode::On);
    }

    #[test]
    fn opening_tony_twice_is_not_a_failure() {
        let (_dir, path) = file();
        start_alone(&path, FIRST);
        assert_eq!(start(&path, true, false, SECOND, |p| *p == FIRST), Mode::On);
        // The first one settling says nothing about the second.
        finish(&path, FIRST);
        assert_eq!(load(&path).starting, Some(SECOND));
        finish(&path, SECOND);
        assert_eq!(load(&path), CLEAN);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn this_process_is_running_and_a_reused_id_is_not() {
        let me = Process::current();
        assert!(me.is_running());
        assert!(!Process { started: me.started + 1, ..me }.is_running());
    }

    #[test]
    fn closing_a_window_that_never_drew_is_a_failed_start() {
        let (_dir, path) = file();
        start_alone(&path, FIRST);
        close(&path, FIRST, false);
        assert_eq!(start_alone(&path, SECOND), Mode::Off);
        set_choice(&path, true);
        start_alone(&path, FIRST);
        close(&path, FIRST, true);
        assert_eq!(start_alone(&path, SECOND), Mode::On);
    }

    #[test]
    fn a_crashed_page_counts_while_settling_and_a_crashed_window_always() {
        assert!(crash_counts(true, false));
        assert!(crash_counts(true, true));
        assert!(crash_counts(false, true));
        assert!(!crash_counts(false, false), "one bad page later on says nothing about the card");
    }

    #[test]
    fn turning_it_on_again_forgets_the_failure() {
        let (_dir, path) = file();
        save(&path, &Saved { failed: true, ..CLEAN });
        set_choice(&path, true);
        assert_eq!(load(&path), CLEAN);
        set_choice(&path, false);
        assert_eq!(start_alone(&path, FIRST), Mode::Off);
        assert!(!load(&path).failed, "the user's choice is not a failure");
    }

    #[test]
    fn machines_that_need_no_care_get_no_file() {
        let (_dir, path) = file();
        assert_eq!(start(&path, false, false, FIRST, |_| false), Mode::Untouched);
        assert!(!path.exists());
    }

    #[test]
    fn the_note_stays_until_everything_watched_has_settled() {
        let watch = Watch::default();
        watch.begin();
        watch.begin();
        assert!(!watch.end());
        assert!(watch.end());
        assert!(!watch.end(), "ending twice changes nothing");
    }

    #[test]
    fn terminals_do_not_see_what_tony_set() {
        assert_eq!(hidden_env(true), ["WEBKIT_DISABLE_DMABUF_RENDERER"]);
    }

    #[test]
    fn terminals_keep_what_the_user_set() {
        assert!(hidden_env(false).is_empty());
    }
}
