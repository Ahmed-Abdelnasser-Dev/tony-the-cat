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

/// `graphics.json` in Tony's config folder.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub choice: Choice,
    /// A start with the graphics card has not settled yet. Found at the next start, it means
    /// that Tony crashed or was killed.
    pub starting: bool,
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
#[must_use]
pub fn choose(needs_care: bool, user_set_env: bool, saved: &Saved) -> Mode {
    if !needs_care || user_set_env {
        Mode::Untouched
    } else if saved.choice == Choice::Off || saved.starting || saved.failed {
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
fn start(path: &Path, needs_care: bool, user_set_env: bool) -> Mode {
    let saved = load(path);
    let mode = choose(needs_care, user_set_env, &saved);
    if mode == Mode::On {
        save(path, &Saved { starting: true, ..saved });
    } else if mode == Mode::Off && saved.starting {
        save(path, &Saved { starting: false, failed: true, ..saved });
    }
    mode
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

    fn count(&self) -> MutexGuard<'_, usize> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct Run {
    path: PathBuf,
    mode: Mode,
    /// Whether the choice is Tony's to make on this machine.
    available: bool,
}

static RUN: OnceLock<Run> = OnceLock::new();
static WATCH: Watch = Watch(Mutex::new(0));
static WINDOW_SETTLED: AtomicBool = AtomicBool::new(false);
static PAGE_OPENED: AtomicBool = AtomicBool::new(false);

/// Call this first thing in `main`, before any other thread exists.
pub fn apply_at_startup() {
    let needs_care = cfg!(target_os = "linux")
        && std::env::var_os("WAYLAND_DISPLAY").is_some()
        && Path::new("/proc/driver/nvidia/version").exists();
    let user_set_env = std::env::var_os(DISABLE_VAR).is_some();
    let path = app_data_dir(None).join("graphics.json");
    let mode = start(&path, needs_care, user_set_env);
    match mode {
        Mode::On => WATCH.begin(),
        // SAFETY: no other thread is running yet.
        Mode::Off => unsafe { std::env::set_var(DISABLE_VAR, "1") },
        Mode::Untouched => {}
    }
    let _ = RUN.set(Run { path, mode, available: needs_care && !user_set_env });
}

fn using_card() -> Option<&'static Run> {
    RUN.get().filter(|run| run.mode == Mode::On)
}

fn settled(run: &Run) {
    if WATCH.end() {
        update(&run.path, |s| s.starting = false);
    }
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
    update(&run.path, |s| s.starting = true);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SETTLE).await;
        settled(run);
    });
}

/// Tony was closed normally, however early.
pub fn closed_normally() {
    if let Some(run) = using_card() {
        update(&run.path, |s| s.starting = false);
    }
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

    const CLEAN: Saved = Saved { choice: Choice::Auto, starting: false, failed: false };

    #[test]
    fn other_machines_are_left_alone() {
        assert_eq!(choose(false, false, &CLEAN), Mode::Untouched);
        assert_eq!(choose(false, false, &Saved { failed: true, ..CLEAN }), Mode::Untouched);
    }

    #[test]
    fn the_users_own_variable_always_wins() {
        for saved in [CLEAN, Saved { starting: true, ..CLEAN }, Saved { choice: Choice::Off, ..CLEAN }] {
            assert_eq!(choose(true, true, &saved), Mode::Untouched);
        }
    }

    #[test]
    fn the_card_is_used_until_something_goes_wrong() {
        assert_eq!(choose(true, false, &CLEAN), Mode::On);
        assert_eq!(choose(true, false, &Saved { starting: true, ..CLEAN }), Mode::Off);
        assert_eq!(choose(true, false, &Saved { failed: true, ..CLEAN }), Mode::Off);
        assert_eq!(choose(true, false, &Saved { choice: Choice::Off, ..CLEAN }), Mode::Off);
    }

    fn file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("made/by/tony/graphics.json");
        (dir, path)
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
        assert_eq!(start(&path, true, false), Mode::On);
        assert!(load(&path).starting, "noted before the window opens");
        // Tony crashed here.
        assert_eq!(start(&path, true, false), Mode::Off);
        assert_eq!(load(&path), Saved { failed: true, ..CLEAN });
        assert_eq!(start(&path, true, false), Mode::Off);
    }

    #[test]
    fn a_finished_start_keeps_the_card() {
        let (_dir, path) = file();
        start(&path, true, false);
        update(&path, |s| s.starting = false);
        assert_eq!(start(&path, true, false), Mode::On);
    }

    #[test]
    fn turning_it_on_again_forgets_the_failure() {
        let (_dir, path) = file();
        save(&path, &Saved { failed: true, ..CLEAN });
        set_choice(&path, true);
        assert_eq!(load(&path), CLEAN);
        set_choice(&path, false);
        assert_eq!(start(&path, true, false), Mode::Off);
        assert!(!load(&path).failed, "the user's choice is not a failure");
    }

    #[test]
    fn machines_that_need_no_care_get_no_file() {
        let (_dir, path) = file();
        assert_eq!(start(&path, false, false), Mode::Untouched);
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
