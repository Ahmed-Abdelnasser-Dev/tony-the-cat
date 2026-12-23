//! Tells the Panes when what they show changes on disk.
//!
//! A folder is watched by itself, not what is in the folders inside it. A file is watched through
//! its folder, so that a save by rename is seen. Changes are collected, so that a storm of them
//! costs a few reports a second. Held per Pane, in memory only: a Pane that goes unwatches, a
//! reload of the window drops all, and at most `MAX_FOLDERS` folders are watched.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use notify::event::{EventKind, ModifyKind, RenameMode};
use notify::{Config, Event, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher};

pub const MAX_FOLDERS: usize = 64;
/// How long changes are collected before they are reported.
const COLLECT: Duration = Duration::from_millis(200);
/// The least time between two reports for a folder.
const REPORT_GAP: Duration = Duration::from_millis(500);
/// How often a folder that went away is looked for.
const RETRY: Duration = Duration::from_secs(1);

#[derive(Default)]
struct Folder {
    /// The paths asked for that need this folder, each with the one file it is about, or none for
    /// everything in the folder.
    watchers: Vec<(String, Option<PathBuf>)>,
    /// Not live: it is not there, and is looked for.
    live: bool,
    changed: HashSet<String>,
    /// When the first change not yet reported came.
    since: Option<Instant>,
    reported: Option<Instant>,
}

impl Folder {
    fn mark(&mut self, event: Option<&Path>, now: Instant) {
        for (asked, file) in &self.watchers {
            let about = match (event, file) {
                // The folder itself, or no telling what.
                (None, _) | (_, None) => true,
                (Some(path), Some(file)) => path == file,
            };
            if about {
                self.changed.insert(asked.clone());
            }
        }
        if !self.changed.is_empty() {
            self.since.get_or_insert(now);
        }
    }

    fn due(&self) -> Option<Instant> {
        let due = self.since? + COLLECT;
        Some(self.reported.map_or(due, |sent| due.max(sent + REPORT_GAP)))
    }
}

#[derive(Default)]
struct State {
    /// How often each path was asked for, and in which folders that is watched.
    asked: HashMap<String, (usize, Vec<PathBuf>)>,
    folders: HashMap<PathBuf, Folder>,
    closed: bool,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    wake: Condvar,
}

impl Shared {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn heard(&self, event: &notify::Result<Event>) {
        let Ok(event) = event else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let now = Instant::now();
        let mut state = self.state();
        let mut news = false;
        if event.need_rescan() {
            for folder in state.folders.values_mut() {
                folder.mark(None, now);
                news = true;
            }
        }
        let went = matches!(
            event.kind,
            EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(RenameMode::From))
        );
        for path in &event.paths {
            // What happens to a watched folder itself, then what happens to something in it.
            if let Some(folder) = state.folders.get_mut(path.as_path()).filter(|f| f.live) {
                folder.live = !went;
                folder.mark(None, now);
                news = true;
            }
            let inside = path.parent().and_then(|parent| state.folders.get_mut(parent));
            if let Some(folder) = inside.filter(|f| f.live) {
                folder.mark(Some(path), now);
                news |= !folder.changed.is_empty();
            }
        }
        if news {
            self.wake.notify_one();
        }
    }
}

type Native = Arc<Mutex<Option<RecommendedWatcher>>>;

fn hold(watcher: &Native) -> MutexGuard<'_, Option<RecommendedWatcher>> {
    watcher.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The watches of the Cockpit.
///
/// The watcher is locked before the state, never while the state is held: its own thread takes
/// the state to report what it saw, and answers `watch` and `unwatch`.
pub struct FileWatches {
    watcher: Native,
    shared: Arc<Shared>,
}

impl FileWatches {
    /// `emit` hears the watched paths that changed, on a thread of this module.
    pub fn new(emit: impl Fn(Vec<String>) + Send + 'static) -> Self {
        let shared = Arc::new(Shared::default());
        let heard = Arc::clone(&shared);
        let native = RecommendedWatcher::new(
            move |event| heard.heard(&event),
            // Without this, listing a folder would count as a change to it.
            Config::default().with_event_kinds(EventKindMask::CORE),
        );
        // Without a watcher every `watch` fails, and the Panes look again when the window is used.
        let watcher: Native = Arc::new(Mutex::new(native.ok()));
        let (state, native) = (Arc::clone(&shared), Arc::clone(&watcher));
        std::thread::spawn(move || report(&state, &native, &emit));
        Self { watcher, shared }
    }

    /// Watches `path`, once more if it is watched already. `Ok(false)`: it is not there yet and
    /// is looked for. An error: it is not watched, and there is nothing to unwatch.
    pub fn watch(&self, path: &str) -> Result<bool, String> {
        let mut watcher = hold(&self.watcher);
        let native = watcher.as_mut().ok_or("Folders cannot be watched")?;
        let mut state = self.shared.state();
        if let Some((count, folders)) = state.asked.get_mut(path) {
            *count += 1;
            let folders = folders.clone();
            return Ok(folders.iter().all(|f| state.folders.get(f).is_some_and(|f| f.live)));
        }
        drop(state);

        let targets = targets(Path::new(path));
        state = self.shared.state();
        let new: Vec<PathBuf> = targets
            .iter()
            .map(|(folder, _)| folder)
            .filter(|folder| !state.folders.contains_key(*folder))
            .cloned()
            .collect();
        if state.folders.len() + new.len() > MAX_FOLDERS {
            return Err(format!("More than {MAX_FOLDERS} folders are watched"));
        }
        let folders: Vec<PathBuf> = targets.iter().map(|(folder, _)| folder.clone()).collect();
        for (folder, file) in targets {
            state.folders.entry(folder).or_default().watchers.push((path.to_owned(), file));
        }
        state.asked.insert(path.to_owned(), (1, folders.clone()));
        drop(state);

        for folder in &new {
            match native.watch(folder, RecursiveMode::NonRecursive) {
                Ok(()) => {
                    if let Some(folder) = self.shared.state().folders.get_mut(folder) {
                        folder.live = true;
                    }
                }
                Err(e) if folder.is_dir() => {
                    forget(native, &self.shared, path);
                    return Err(e.to_string());
                }
                Err(_) => self.shared.wake.notify_one(),
            }
        }
        let state = self.shared.state();
        Ok(folders.iter().all(|f| state.folders.get(f).is_some_and(|f| f.live)))
    }

    pub fn unwatch(&self, path: &str) {
        let mut watcher = hold(&self.watcher);
        let Some(native) = watcher.as_mut() else { return };
        {
            let mut state = self.shared.state();
            let Some((count, _)) = state.asked.get_mut(path) else { return };
            *count -= 1;
            if *count > 0 {
                return;
            }
        }
        forget(native, &self.shared, path);
    }

    /// Drops every watch, for a window that starts over.
    pub fn clear(&self) {
        let mut watcher = hold(&self.watcher);
        let folders: Vec<PathBuf> = {
            let mut state = self.shared.state();
            state.asked.clear();
            state.folders.drain().map(|(folder, _)| folder).collect()
        };
        if let Some(native) = watcher.as_mut() {
            for folder in folders {
                let _ = native.unwatch(&folder);
            }
        }
    }
}

impl Drop for FileWatches {
    fn drop(&mut self) {
        self.shared.state().closed = true;
        self.shared.wake.notify_one();
    }
}

/// The folders to watch for a path: its own if it is one, else the folder it is in, and for a
/// link also the folder of the file behind it.
fn targets(path: &Path) -> Vec<(PathBuf, Option<PathBuf>)> {
    if path.is_dir() {
        return vec![(path.to_path_buf(), None)];
    }
    let in_folder = |file: PathBuf| {
        let folder = file.parent().unwrap_or(&file).to_path_buf();
        (folder, Some(file))
    };
    let mut targets = vec![in_folder(path.to_path_buf())];
    if path.is_symlink()
        && let Ok(real) = std::fs::canonicalize(path)
    {
        targets.push(in_folder(real));
    }
    targets
}

/// Takes a path out, and stops watching the folders nothing else needs.
fn forget(native: &mut RecommendedWatcher, shared: &Shared, path: &str) {
    let unused: Vec<PathBuf> = {
        let mut state = shared.state();
        let Some((_, folders)) = state.asked.remove(path) else { return };
        folders
            .into_iter()
            .filter(|name| {
                let Some(folder) = state.folders.get_mut(name) else { return false };
                folder.watchers.retain(|(asked, _)| asked != path);
                folder.changed.remove(path);
                if folder.watchers.is_empty() {
                    state.folders.remove(name);
                    return true;
                }
                false
            })
            .collect()
    };
    for folder in unused {
        // Fails for a folder that is gone, which the system has dropped already.
        let _ = native.unwatch(&folder);
    }
}

/// Reports what is due and looks for the folders that went away, until the watches are dropped.
fn report(shared: &Shared, watcher: &Native, emit: &dyn Fn(Vec<String>)) {
    let mut retry = Instant::now();
    loop {
        let mut state = shared.state();
        let lost = state.folders.values().any(|f| !f.live);
        let next = state.folders.values().filter_map(Folder::due).chain(lost.then_some(retry)).min();
        state = match next {
            _ if state.closed => return,
            None => shared.wake.wait(state).unwrap_or_else(PoisonError::into_inner),
            Some(at) => {
                let wait = at.saturating_duration_since(Instant::now());
                shared.wake.wait_timeout(state, wait).unwrap_or_else(PoisonError::into_inner).0
            }
        };
        let now = Instant::now();
        let mut paths = HashSet::new();
        for folder in state.folders.values_mut() {
            if folder.due().is_some_and(|due| due <= now) {
                paths.extend(folder.changed.drain());
                folder.since = None;
                folder.reported = Some(now);
            }
        }
        let lost = state.folders.values().any(|f| !f.live);
        drop(state);
        if !paths.is_empty() {
            emit(paths.into_iter().collect());
        }
        if lost && now >= retry {
            retry = now + RETRY;
            look_for_lost(shared, watcher);
        }
    }
}

fn look_for_lost(shared: &Shared, watcher: &Native) {
    let mut watcher = hold(watcher);
    let Some(native) = watcher.as_mut() else { return };
    let lost: Vec<PathBuf> = {
        let state = shared.state();
        state.folders.iter().filter(|(_, f)| !f.live).map(|(name, _)| name.clone()).collect()
    };
    for name in lost.iter().filter(|name| name.is_dir()) {
        // A renamed folder is still watched where it went.
        let _ = native.unwatch(name);
        if native.watch(name, RecursiveMode::NonRecursive).is_ok()
            && let Some(folder) = shared.state().folders.get_mut(name)
        {
            folder.live = true;
            folder.mark(None, Instant::now());
        }
    }
}

#[tauri::command(async)]
pub fn watch_path(path: String, watches: tauri::State<'_, FileWatches>) -> Result<bool, String> {
    watches.watch(&path)
}

#[tauri::command(async)]
pub fn unwatch_path(path: String, watches: tauri::State<'_, FileWatches>) {
    watches.unwatch(&path);
}
