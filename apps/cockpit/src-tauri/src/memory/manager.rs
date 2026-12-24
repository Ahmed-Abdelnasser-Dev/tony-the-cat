//! Memory manager: tracks hidden resources and executes policy actions.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::measure::UsageSample;
use super::policy::{
    Action, LifecycleState, ResourceId, ResourceKind, ResourceSnapshot, Signals,
};

/// A shell found to have a running child is not probed again until it has new output or
/// interaction, or this long has passed.
pub const CHILD_RECHECK_AFTER: Duration = Duration::from_secs(600);

/// A Pane with output newer than this is busy (Never-auto).
pub const BUSY_WINDOW: Duration = Duration::from_secs(120);

#[derive(Debug)]
struct Tracked {
    kind: ResourceKind,
    state: LifecycleState,
    supports_freeze: bool,
    visible: bool,
    hidden_since: Option<Instant>,
    woken_at: Option<Instant>,
    audio: bool,
    /// A page that holds typed text, or did not say that it holds none.
    unsaved: bool,
    /// The agent says that it works or waits for an answer.
    agent_active: bool,
    pinned: bool,
    last_output: Option<Instant>,
    last_interaction: Option<Instant>,
    measured_bytes: Option<u64>,
}

#[derive(Default)]
struct WorkspaceTrack {
    active: Option<String>,
    inactive_since: HashMap<String, Instant>,
}

/// Registry of lifecycle-managed resources. Managed as Tauri state.
#[derive(Default)]
pub struct MemoryManager {
    inner: Mutex<HashMap<ResourceId, Tracked>>,
    workspaces: Mutex<WorkspaceTrack>,
    sample: Mutex<UsageSample>,
    /// Last measured bytes of each resource at the moment it was slept.
    saved: Mutex<HashMap<ResourceId, u64>>,
    /// Workspaces whose every resource is pinned awake (Keep awake). Kept here, not
    /// passed per call, so the ticker and the commands see one source of truth.
    keep_awake: Mutex<HashSet<String>>,
    /// Panes whose shell was last found to have a running child, and when.
    child_seen: Mutex<HashMap<String, Instant>>,
}

#[derive(Clone, Serialize)]
struct PaneSleptPayload {
    pane_id: String,
}

/// Pure guard for sleeping a PTY Pane: never while its Workspace is active, and
/// never a shell that still has a running child program.
#[must_use]
pub fn should_sleep_pty(pane_active: bool, kind: ResourceKind, has_child: bool) -> bool {
    !pane_active && !(kind == ResourceKind::Shell && has_child)
}

impl MemoryManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<ResourceId, Tracked>> {
        self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Marks a resource visible (registering it if new) and returns its previous
    /// state so the caller knows whether to thaw or recreate it.
    pub fn note_shown(
        &self,
        id: ResourceId,
        kind: ResourceKind,
        supports_freeze: bool,
        now: Instant,
    ) -> LifecycleState {
        self.clear_saved(&id);
        let mut map = self.lock();
        let t = map.entry(id).or_insert(Tracked {
            kind,
            state: LifecycleState::Awake,
            supports_freeze,
            visible: true,
            hidden_since: None,
            woken_at: None,
            audio: false,
            unsaved: false,
            agent_active: false,
            pinned: false,
            last_output: None,
            last_interaction: None,
            measured_bytes: None,
        });
        let prev = t.state;
        if matches!(prev, LifecycleState::Frozen | LifecycleState::Asleep) {
            t.woken_at = Some(now);
        }
        t.visible = true;
        t.hidden_since = None;
        // The user may change the text now: ask the page again the next time.
        t.unsaved = false;
        t.supports_freeze = supports_freeze;
        // Where tabs freeze, sound is looked for at every freeze. Elsewhere the page only says
        // when sound starts and stops, so what it said last still holds.
        if supports_freeze {
            t.audio = false;
        }
        prev
    }

    pub fn note_hidden(&self, id: &ResourceId, now: Instant) {
        if let Some(t) = self.lock().get_mut(id) {
            mark_hidden(t, now);
        }
    }

    /// A tab that is only `covered`, by a menu or a dialog, is still in use.
    pub fn note_tab_hidden(&self, id: &ResourceId, covered: bool, now: Instant) {
        if !covered {
            self.note_hidden(id, now);
        }
    }

    /// Marks every tracked resource of `pane_id` hidden, except sub-resource `keep`.
    pub fn note_pane_hidden_except(&self, pane_id: &str, keep: Option<&str>, now: Instant) {
        for (id, t) in self.lock().iter_mut() {
            if id.pane_id == pane_id && id.sub_id.as_deref() != keep {
                mark_hidden(t, now);
            }
        }
    }

    pub fn note_state(&self, id: &ResourceId, state: LifecycleState) {
        if let Some(t) = self.lock().get_mut(id) {
            t.state = state;
            if state == LifecycleState::Asleep {
                t.audio = false; // its page is gone
            }
        }
    }

    /// Marks `id` Frozen only if it is still hidden. Returns false when it was
    /// shown (or forgotten) meanwhile, so the caller must undo the suspend.
    pub fn mark_frozen_if_hidden(&self, id: &ResourceId) -> bool {
        match self.lock().get_mut(id) {
            Some(t) if !t.visible && t.state == LifecycleState::Awake => {
                t.state = LifecycleState::Frozen;
                true
            }
            _ => false,
        }
    }

    pub fn note_audio(&self, id: &ResourceId, playing: bool) {
        if let Some(t) = self.lock().get_mut(id) {
            t.audio = playing;
        }
    }

    /// An editor Pane plays an audio or video file. It is tracked only while it plays.
    pub fn note_media_playing(&self, id: ResourceId) {
        self.lock().insert(
            id,
            Tracked {
                kind: ResourceKind::Editor,
                state: LifecycleState::Awake,
                supports_freeze: false,
                visible: true,
                hidden_since: None,
                woken_at: None,
                audio: true,
                unsaved: false,
                agent_active: false,
                pinned: false,
                last_output: None,
                last_interaction: None,
                measured_bytes: None,
            },
        );
    }

    pub fn note_media_stopped(&self, pane_id: &str) {
        self.lock().retain(|id, t| id.pane_id != pane_id || t.kind != ResourceKind::Editor);
    }

    /// A window that loads again plays nothing, whatever was playing before.
    pub fn forget_media(&self) {
        self.lock().retain(|_, t| t.kind != ResourceKind::Editor);
    }

    pub fn note_unsaved(&self, id: &ResourceId, unsaved: bool) {
        if let Some(t) = self.lock().get_mut(id) {
            // An answer that comes after the tab is shown again is out of date.
            t.unsaved = unsaved && !t.visible;
            if t.unsaved && t.state == LifecycleState::Frozen {
                t.state = LifecycleState::Awake; // it was thawed to answer
            }
        }
    }

    pub fn forget(&self, id: &ResourceId) {
        self.lock().remove(id);
        self.clear_saved(id);
    }

    /// Drops the inactive-since record of a removed Workspace.
    pub fn forget_workspace(&self, workspace_id: &str) {
        let mut ws = self.workspaces.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        ws.inactive_since.remove(workspace_id);
        self.set_keep_awake(workspace_id, false);
        if ws.active.as_deref() == Some(workspace_id) {
            ws.active = None;
        }
    }

    pub fn forget_panes(&self, pane_ids: &[String]) {
        self.lock().retain(|id, _| !pane_ids.contains(&id.pane_id));
        self.saved
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .retain(|id, _| !pane_ids.contains(&id.pane_id));
        self.child_seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .retain(|pane_id, _| !pane_ids.contains(pane_id));
    }

    /// Registers a started PTY Pane as Awake. A restart after sleep sets `woken_at`.
    /// `pinned` marks Never-auto Panes (Gemini/Codex, Claude without a session id).
    pub fn note_pty_started(&self, id: ResourceId, kind: ResourceKind, pinned: bool, now: Instant) {
        self.clear_child(&id.pane_id);
        self.clear_saved(&id);
        let mut map = self.lock();
        let t = map.entry(id).or_insert(Tracked {
            kind,
            state: LifecycleState::Awake,
            supports_freeze: false,
            visible: true,
            hidden_since: None,
            woken_at: None,
            audio: false,
            unsaved: false,
            agent_active: false,
            pinned,
            last_output: None,
            last_interaction: None,
            measured_bytes: None,
        });
        if t.state == LifecycleState::Asleep {
            t.woken_at = Some(now);
        }
        t.kind = kind;
        t.state = LifecycleState::Awake;
        t.pinned = pinned;
        t.agent_active = false;
        // A fresh start counts as activity so a just-opened Pane is not instantly idle.
        t.last_interaction = Some(now);
    }

    /// Records a child-process probe result for `pane_id`. Only a positive result is kept.
    pub fn note_child_result(&self, pane_id: &str, has_child: bool, now: Instant) {
        let mut seen = self.child_seen.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if has_child {
            seen.insert(pane_id.to_owned(), now);
        } else {
            seen.remove(pane_id);
        }
    }

    /// `true` while a positive probe result for `pane_id` is still trusted at `now`.
    #[must_use]
    pub fn child_known(&self, pane_id: &str, now: Instant) -> bool {
        self.child_seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(pane_id)
            .is_some_and(|t| now.saturating_duration_since(*t) < CHILD_RECHECK_AFTER)
    }

    fn clear_child(&self, pane_id: &str) {
        self.child_seen
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(pane_id);
    }

    pub fn note_output(&self, pane_id: &str, now: Instant) {
        self.clear_child(pane_id);
        for (id, t) in self.lock().iter_mut() {
            if id.sub_id.is_none() && id.pane_id == pane_id {
                t.last_output = Some(now);
            }
        }
    }

    /// What the agent in `pane_id` says about itself: working or asking counts as busy.
    pub fn note_agent_active(&self, pane_id: &str, active: bool) {
        for (id, t) in self.lock().iter_mut() {
            if id.sub_id.is_none() && id.pane_id == pane_id {
                t.agent_active = active;
            }
        }
    }

    pub fn note_interaction(&self, pane_id: &str, now: Instant) {
        self.clear_child(pane_id);
        for (id, t) in self.lock().iter_mut() {
            if id.sub_id.is_none() && id.pane_id == pane_id {
                t.last_interaction = Some(now);
            }
        }
    }

    /// Records the Workspace switch: the previously active Workspace becomes
    /// inactive as of `now`, and `next_active` is no longer inactive.
    pub fn note_workspace_switch(&self, next_active: &str, now: Instant) {
        let mut ws = self.workspaces.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if ws.active.as_deref() == Some(next_active) {
            return;
        }
        if let Some(prev) = ws.active.take() {
            ws.inactive_since.insert(prev, now);
        }
        ws.inactive_since.remove(next_active);
        ws.active = Some(next_active.to_owned());
    }

    /// Pins (or unpins) every resource of `workspace_id`.
    pub fn set_keep_awake(&self, workspace_id: &str, keep: bool) {
        let mut set = self.keep_awake.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if keep {
            set.insert(workspace_id.to_owned());
        } else {
            set.remove(workspace_id);
        }
    }

    #[must_use]
    pub fn keep_awake_workspaces(&self) -> Vec<String> {
        let mut v: Vec<String> = self
            .keep_awake
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .iter()
            .cloned()
            .collect();
        v.sort();
        v
    }

    fn clear_saved(&self, id: &ResourceId) {
        self.saved
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(id);
    }

    /// Stores a fresh measurement and feeds each PTY resource its Pane's byte total.
    /// A Pane absent from the sample (asleep, not started) has no measurement.
    pub fn set_sample(&self, sample: UsageSample) {
        for (id, t) in self.lock().iter_mut() {
            if matches!(t.kind, ResourceKind::Agent | ResourceKind::Shell) && id.sub_id.is_none() {
                t.measured_bytes = sample
                    .pane_processes
                    .get(&id.pane_id)
                    .map(|p| p.iter().map(|u| u.bytes).sum());
            }
        }
        *self.sample.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = sample;
    }

    #[must_use]
    pub fn sample(&self) -> UsageSample {
        self.sample
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// Records the last measured bytes of `id` as saved by sleeping it.
    pub fn note_slept_bytes(&self, id: &ResourceId) {
        let bytes = self.lock().get(id).and_then(|t| t.measured_bytes);
        if let Some(b) = bytes.filter(|b| *b > 0) {
            self.saved
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .insert(id.clone(), b);
        }
    }

    #[must_use]
    pub fn saved_bytes(&self) -> u64 {
        self.saved
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .values()
            .sum()
    }

    #[must_use]
    pub fn snapshot(&self, active_workspace: Option<&str>, now: Instant) -> Vec<ResourceSnapshot> {
        let inactive_since = self
            .workspaces
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .inactive_since
            .clone();
        let keep_awake = self
            .keep_awake
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        self.lock()
            .iter()
            .map(|(id, t)| {
                let workspace_active = active_workspace == Some(id.workspace_id.as_str());
                let mut signals = Signals {
                    visible: t.visible,
                    hidden_since: t.hidden_since,
                    audio: t.audio,
                    dirty: t.unsaved,
                    workspace_active,
                    woken_at: t.woken_at,
                    supports_freeze: t.supports_freeze,
                    ..Signals::default()
                };
                if matches!(t.kind, ResourceKind::Agent | ResourceKind::Shell) {
                    signals.visible = workspace_active;
                    signals.hidden_since = inactive_since.get(&id.workspace_id).copied();
                    signals.last_output = t.last_output;
                    signals.last_interaction = t.last_interaction;
                    signals.busy = t.agent_active
                        || t
                            .last_output
                            .is_some_and(|o| now.saturating_duration_since(o) < BUSY_WINDOW);
                    signals.pinned = t.pinned;
                    signals.measured_bytes = t.measured_bytes;
                }
                signals.pinned |= keep_awake.contains(&id.workspace_id);
                ResourceSnapshot {
                    id: id.clone(),
                    kind: t.kind,
                    state: t.state,
                    signals,
                }
            })
            .collect()
    }
}

fn mark_hidden(t: &mut Tracked, now: Instant) {
    if t.visible || t.hidden_since.is_none() {
        t.visible = false;
        t.hidden_since = Some(now);
    }
}

/// Executes one policy action. Contract seam: Stage 2 adds Agent/Shell arms.
/// The caller must hold the browser `SHOW_LOCK`.
pub fn execute<R: Runtime>(app: &AppHandle<R>, snapshot: &ResourceSnapshot, action: &Action) {
    execute_with(app, snapshot, action, false, None);
}

/// Like [`execute`]. `force` (Make idle with force) also closes a shell that still has a
/// running child program; it never closes a Pane of the active Workspace. `has_child` is a
/// probe result obtained by the caller off the runtime; `None` probes inline (slow).
pub fn execute_with<R: Runtime>(
    app: &AppHandle<R>,
    snapshot: &ResourceSnapshot,
    action: &Action,
    force: bool,
    has_child: Option<bool>,
) {
    match snapshot.kind {
        ResourceKind::BrowserTab => {
            let Some(tab_id) = snapshot.id.sub_id.as_deref() else {
                return;
            };
            let pane_id = &snapshot.id.pane_id;
            match action {
                Action::Sleep(_) => {
                    note_slept(app, &snapshot.id);
                    crate::browser::sleep_tab(app, pane_id, tab_id);
                }
                Action::Freeze(_) => {
                    // Asynchronous: the browser marks the tab Frozen (or flags audio)
                    // from the suspend completion callback, not here.
                    let _ = crate::browser::freeze_tab(app, pane_id, tab_id);
                }
            }
        }
        ResourceKind::Agent | ResourceKind::Shell => {
            if matches!(action, Action::Sleep(_)) {
                sleep_pty(app, snapshot, force, has_child);
            }
        }
        _ => {}
    }
}

fn note_slept<R: Runtime>(app: &AppHandle<R>, id: &ResourceId) {
    if let Some(mem) = app.try_state::<MemoryManager>() {
        mem.note_slept_bytes(id);
    }
}

/// Closes an idle background PTY Pane. The terminal history file is kept, so the
/// Pane replays (shell) or resumes (Claude) when its Workspace becomes active again.
fn sleep_pty<R: Runtime>(
    app: &AppHandle<R>,
    snapshot: &ResourceSnapshot,
    force: bool,
    known_child: Option<bool>,
) {
    let (Some(state), Some(mem)) = (
        app.try_state::<crate::AppState>(),
        app.try_state::<MemoryManager>(),
    ) else {
        return;
    };
    let pane_id = &snapshot.id.pane_id;
    // Slow process scan first, with no locks held. Only a shell that is a candidate.
    let has_child = !force
        && snapshot.kind == ResourceKind::Shell
        && known_child.unwrap_or_else(|| state.pty.has_active_child(pane_id));
    // Re-check under the cockpit lock and mark not running, then release the lock BEFORE
    // calling blocking `state.pty.close(pane_id)` so we never hold `state.manager` across wait().
    let should_close = {
        let Ok(mut m) = state.manager.lock() else {
            return;
        };
        if !should_sleep_pty(m.is_pane_active(pane_id), snapshot.kind, has_child) {
            return;
        }
        // Record what sleeping frees while the process tree is still alive.
        mem.note_slept_bytes(&snapshot.id);
        m.set_pane_running(pane_id, false);
        true
    };
    let closed = if should_close {
        state.pty.close(pane_id)
    } else {
        false
    };
    mem.note_state(&snapshot.id, LifecycleState::Asleep);
    // A process that had already exited is marked Asleep silently: nothing was slept.
    if closed {
        crate::forget_agent_status(app, pane_id);
        let _ = app.emit(
            "pane-slept",
            PaneSleptPayload {
                pane_id: pane_id.clone(),
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn rid(ws: &str, pane: &str, tab: &str) -> ResourceId {
        ResourceId {
            workspace_id: ws.into(),
            pane_id: pane.into(),
            sub_id: Some(tab.into()),
        }
    }

    fn show(m: &MemoryManager, id: &ResourceId, now: Instant) -> LifecycleState {
        m.note_shown(id.clone(), ResourceKind::BrowserTab, true, now)
    }

    #[test]
    fn shown_then_hidden_produces_hidden_snapshot() {
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        show(&m, &id, t0);
        let t = t0 + Duration::from_secs(3);
        m.note_hidden(&id, t);
        let s = m.snapshot(None, Instant::now());
        assert_eq!(s.len(), 1);
        assert!(!s[0].signals.visible);
        assert_eq!(s[0].signals.hidden_since, Some(t));
    }

    #[test]
    fn typed_text_keeps_a_tab_awake_until_it_is_shown_and_emptied() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        let hours = |n: u64| t0 + Duration::from_secs(n * 3600);
        let next = |now| decide(&Policy::default(), &m.snapshot(None, now), now);
        show(&m, &id, t0);
        m.note_hidden(&id, t0);
        m.note_unsaved(&id, true);
        assert_eq!(next(hours(10)), vec![]);

        show(&m, &id, hours(10));
        m.note_hidden(&id, hours(10));
        assert_eq!(next(hours(11)), vec![Action::Sleep(id.clone())], "asked again after being shown");
        m.note_unsaved(&id, false);
        assert_eq!(next(hours(11)), vec![Action::Sleep(id.clone())]);
        m.note_state(&id, LifecycleState::Asleep);
        assert_eq!(show(&m, &id, hours(12)), LifecycleState::Asleep, "wakes as a tab to load again");
    }

    #[test]
    fn a_tab_still_playing_after_it_was_covered_and_uncovered_stays_awake() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        // Linux: the page only reports when sound starts or stops.
        m.note_shown(id.clone(), ResourceKind::BrowserTab, false, t0);
        m.note_audio(&id, true);
        m.note_tab_hidden(&id, true, t0);
        m.note_shown(id.clone(), ResourceKind::BrowserTab, false, t0);
        m.note_hidden(&id, t0);
        let later = t0 + Duration::from_secs(3600);
        assert_eq!(decide(&Policy::default(), &m.snapshot(None, later), later), vec![]);
        // Its page is gone after "Make idle", and the sound with it.
        m.note_state(&id, LifecycleState::Asleep);
        m.note_shown(id.clone(), ResourceKind::BrowserTab, false, later);
        assert!(!m.snapshot(None, later)[0].signals.audio);
        // Windows: sound is looked for again at every freeze.
        m.note_audio(&id, true);
        m.note_shown(id.clone(), ResourceKind::BrowserTab, true, later);
        assert!(!m.snapshot(None, later)[0].signals.audio);
    }

    #[test]
    fn a_covered_tab_is_not_hidden_until_it_really_is() {
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        show(&m, &id, t0);
        m.note_tab_hidden(&id, true, t0 + Duration::from_secs(1));
        assert!(m.snapshot(None, t0)[0].signals.visible);
        let t = t0 + Duration::from_secs(900);
        m.note_tab_hidden(&id, false, t);
        let s = m.snapshot(None, t);
        assert!(!s[0].signals.visible);
        assert_eq!(s[0].signals.hidden_since, Some(t));
    }

    #[test]
    fn media_that_plays_is_never_auto_and_is_forgotten_when_it_stops() {
        let m = MemoryManager::new();
        let id = pid("w", "p1");
        m.note_media_playing(id.clone());
        m.note_media_playing(id.clone());
        let snaps = m.snapshot(None, Instant::now());
        assert_eq!(snaps.len(), 1);
        assert_eq!(crate::memory::loss_class(snaps[0].kind, &snaps[0].signals), crate::memory::LossClass::NeverAuto);
        m.note_media_stopped("p1");
        assert!(m.snapshot(None, Instant::now()).is_empty());
    }

    #[test]
    fn a_reload_forgets_all_that_played_and_nothing_else() {
        let m = MemoryManager::new();
        let now = Instant::now();
        start(&m, &pid("w", "shell"), ResourceKind::Shell, false, now);
        m.note_media_playing(pid("w", "p1"));
        m.note_media_playing(pid("x", "p2"));
        m.forget_media();
        let left: Vec<_> = m.snapshot(None, now).into_iter().map(|s| s.kind).collect();
        assert_eq!(left, vec![ResourceKind::Shell]);
    }

    #[test]
    fn media_stopping_leaves_the_panes_other_resources() {
        let m = MemoryManager::new();
        let now = Instant::now();
        start(&m, &pid("w", "p1"), ResourceKind::Shell, false, now);
        m.note_media_stopped("p1");
        assert_eq!(m.snapshot(None, now).len(), 1);
    }

    #[test]
    fn note_shown_reports_previous_state_and_sets_woken_at() {
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        assert_eq!(show(&m, &id, t0), LifecycleState::Awake);
        m.note_state(&id, LifecycleState::Frozen);
        let now = t0 + Duration::from_secs(10);
        assert_eq!(show(&m, &id, now), LifecycleState::Frozen);
        let s = m.snapshot(None, Instant::now());
        assert_eq!(s[0].signals.woken_at, Some(now));
        assert!(s[0].signals.visible);
        assert_eq!(s[0].signals.hidden_since, None);
    }

    #[test]
    fn audio_tab_is_never_frozen() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        show(&m, &id, t0);
        m.note_hidden(&id, t0);
        m.note_audio(&id, true);
        let later = t0 + Duration::from_secs(600);
        assert!(decide(&Policy::default(), &m.snapshot(None, Instant::now()), later).is_empty());
    }

    #[test]
    fn frozen_only_marked_while_still_hidden() {
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        show(&m, &id, t0);
        m.note_hidden(&id, t0);
        assert!(m.mark_frozen_if_hidden(&id));
        show(&m, &id, t0);
        m.note_state(&id, LifecycleState::Awake);
        assert!(!m.mark_frozen_if_hidden(&id));
    }

    #[test]
    fn snapshot_marks_workspace_active() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        show(&m, &rid("a", "p1", "t"), t0);
        show(&m, &rid("b", "p2", "t"), t0);
        for s in m.snapshot(Some("a"), Instant::now()) {
            assert_eq!(s.signals.workspace_active, s.id.workspace_id == "a");
        }
    }

    #[test]
    fn forget_panes_removes_all_tabs_of_pane() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        show(&m, &rid("a", "p1", "t1"), t0);
        show(&m, &rid("a", "p1", "t2"), t0);
        show(&m, &rid("a", "p2", "t1"), t0);
        m.forget_panes(&["p1".to_string()]);
        let s = m.snapshot(None, Instant::now());
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].id.pane_id, "p2");
    }

    #[test]
    fn hide_twice_keeps_first_hidden_since() {
        let m = MemoryManager::new();
        let id = rid("a", "p", "t");
        let t0 = Instant::now();
        show(&m, &id, t0);
        let first = t0 + Duration::from_secs(1);
        m.note_hidden(&id, first);
        m.note_hidden(&id, t0 + Duration::from_secs(9));
        assert_eq!(m.snapshot(None, Instant::now())[0].signals.hidden_since, Some(first));
    }

    #[test]
    fn pane_hidden_except_keeps_the_kept_tab_visible() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        show(&m, &rid("a", "p", "t1"), t0);
        show(&m, &rid("a", "p", "t2"), t0);
        m.note_pane_hidden_except("p", Some("t2"), t0);
        for s in m.snapshot(None, Instant::now()) {
            assert_eq!(s.signals.visible, s.id.sub_id.as_deref() == Some("t2"));
        }
    }
    fn pid(ws: &str, pane: &str) -> ResourceId {
        ResourceId {
            workspace_id: ws.into(),
            pane_id: pane.into(),
            sub_id: None,
        }
    }

    fn start(m: &MemoryManager, id: &ResourceId, kind: ResourceKind, pinned: bool, now: Instant) {
        m.note_pty_started(id.clone(), kind, pinned, now);
    }

    fn min(n: u64) -> Duration {
        Duration::from_secs(n * 60)
    }

    #[test]
    fn pty_resource_hidden_since_follows_workspace_switch() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        let t = t0 + Duration::from_secs(30);
        m.note_workspace_switch("b", t);
        let s = m.snapshot(Some("b"), t);
        assert!(!s[0].signals.visible);
        assert_eq!(s[0].signals.hidden_since, Some(t));
    }

    #[test]
    fn switching_back_makes_it_visible_again() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Shell, false, t0);
        m.note_workspace_switch("b", t0 + Duration::from_secs(5));
        m.note_workspace_switch("a", t0 + Duration::from_secs(9));
        let s = m.snapshot(Some("a"), t0 + Duration::from_secs(10));
        assert!(s[0].signals.visible);
        assert_eq!(s[0].signals.hidden_since, None);
    }

    #[test]
    fn a_working_or_asking_agent_is_busy() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        m.note_workspace_switch("b", t0);
        let now = t0 + Duration::from_secs(10 * 3600);
        assert!(!decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
        m.note_agent_active("p", true);
        assert!(m.snapshot(Some("b"), now)[0].signals.busy);
        assert!(decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
        m.note_agent_active("p", false);
        assert!(!m.snapshot(Some("b"), now)[0].signals.busy);
    }

    #[test]
    fn an_agent_that_starts_again_is_not_active_until_it_says_so() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        let id = pid("a", "p");
        start(&m, &id, ResourceKind::Agent, false, t0);
        m.note_agent_active("p", true);
        m.note_state(&id, LifecycleState::Asleep);
        let now = t0 + min(90);
        start(&m, &id, ResourceKind::Agent, false, now);
        assert!(!m.snapshot(Some("a"), now)[0].signals.busy);
    }

    #[test]
    fn recent_output_marks_busy() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        let now = t0 + Duration::from_secs(1000);
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        m.note_output("p", now - Duration::from_secs(60));
        assert!(m.snapshot(Some("b"), now)[0].signals.busy);
        m.note_output("p", now - Duration::from_secs(150));
        assert!(!m.snapshot(Some("b"), now)[0].signals.busy);
    }

    #[test]
    fn idle_background_agent_sleeps_after_threshold() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        let id = pid("a", "p");
        start(&m, &id, ResourceKind::Agent, false, t0);
        m.note_workspace_switch("b", t0 + min(1));
        let before = t0 + min(1) + min(29);
        assert!(decide(&Policy::default(), &m.snapshot(Some("b"), before), before).is_empty());
        let now = t0 + min(1) + min(31);
        assert_eq!(
            decide(&Policy::default(), &m.snapshot(Some("b"), now), now),
            vec![Action::Sleep(id)]
        );
    }

    #[test]
    fn pinned_agent_never_sleeps() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Agent, true, t0);
        m.note_workspace_switch("b", t0);
        let now = t0 + Duration::from_secs(10 * 3600);
        assert!(decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
    }

    #[test]
    fn restart_after_sleep_sets_woken_at() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        let id = pid("a", "p");
        start(&m, &id, ResourceKind::Agent, false, t0);
        m.note_state(&id, LifecycleState::Asleep);
        let now = t0 + min(90);
        start(&m, &id, ResourceKind::Agent, false, now);
        let s = m.snapshot(Some("a"), now);
        assert_eq!(s[0].signals.woken_at, Some(now));
        assert_eq!(s[0].state, LifecycleState::Awake);
    }

    #[test]
    fn interaction_resets_idle() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        m.note_workspace_switch("b", t0);
        let now = t0 + min(120);
        m.note_interaction("p", now - min(5));
        assert!(decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
    }

    #[test]
    fn forget_panes_removes_pty_resource() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        start(&m, &pid("a", "p"), ResourceKind::Shell, false, t0);
        m.forget_panes(&["p".to_string()]);
        assert!(m.snapshot(None, t0).is_empty());
    }

    #[test]
    fn positive_child_result_is_remembered_until_activity_or_timeout() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        assert!(!m.child_known("p", t0));
        m.note_child_result("p", true, t0);
        assert!(m.child_known("p", t0 + CHILD_RECHECK_AFTER - Duration::from_secs(1)));
        assert!(!m.child_known("p", t0 + CHILD_RECHECK_AFTER));
        m.note_child_result("p", true, t0);
        m.note_output("p", t0);
        assert!(!m.child_known("p", t0));
        m.note_child_result("p", true, t0);
        m.note_interaction("p", t0);
        assert!(!m.child_known("p", t0));
        m.note_child_result("p", true, t0);
        m.note_child_result("p", false, t0);
        assert!(!m.child_known("p", t0));
    }

    #[test]
    fn should_sleep_pty_guards_active_and_running_children() {
        assert!(!should_sleep_pty(true, ResourceKind::Agent, false));
        assert!(!should_sleep_pty(true, ResourceKind::Shell, false));
        assert!(!should_sleep_pty(false, ResourceKind::Shell, true));
        assert!(should_sleep_pty(false, ResourceKind::Shell, false));
        assert!(should_sleep_pty(false, ResourceKind::Agent, true));
    }

    #[test]
    fn note_workspace_switch_is_idempotent() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        m.note_workspace_switch("b", t0 + Duration::from_secs(5));
        m.note_workspace_switch("b", t0 + Duration::from_secs(50));
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        let s = m.snapshot(Some("b"), t0 + Duration::from_secs(60));
        assert_eq!(s[0].signals.hidden_since, Some(t0 + Duration::from_secs(5)));
    }

    #[test]
    fn forget_workspace_clears_inactive_since() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        m.note_workspace_switch("b", t0 + Duration::from_secs(5));
        m.forget_workspace("a");
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        assert_eq!(m.snapshot(Some("b"), t0)[0].signals.hidden_since, None);
    }

    #[test]
    fn set_sample_feeds_measured_bytes_to_agent_resources() {
        use super::super::measure::{ProcUsage, UsageSample};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        let u = |bytes| ProcUsage { pid: 1, name: "x".into(), bytes };
        let mut sample = UsageSample::default();
        sample.pane_processes.insert("p".into(), vec![u(100), u(50)]);
        m.set_sample(sample);
        assert_eq!(m.snapshot(Some("a"), t0)[0].signals.measured_bytes, Some(150));
        assert_eq!(m.sample().pane_processes["p"].len(), 2);
    }

    #[test]
    fn saved_bytes_recorded_on_sleep_and_cleared_on_wake() {
        use super::super::measure::{ProcUsage, UsageSample};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        let id = pid("a", "p");
        start(&m, &id, ResourceKind::Agent, false, t0);
        let mut sample = UsageSample::default();
        sample.pane_processes.insert(
            "p".into(),
            vec![ProcUsage { pid: 1, name: "x".into(), bytes: 700 }],
        );
        m.set_sample(sample);
        m.note_slept_bytes(&id);
        assert_eq!(m.saved_bytes(), 700);
        start(&m, &id, ResourceKind::Agent, false, t0);
        assert_eq!(m.saved_bytes(), 0);
        m.note_slept_bytes(&id);
        assert_eq!(m.saved_bytes(), 700);
        m.note_shown(id.clone(), ResourceKind::Agent, false, t0);
        assert_eq!(m.saved_bytes(), 0);
    }

    #[test]
    fn keep_awake_workspace_pins_its_resources() {
        use super::super::policy::{decide, Policy};
        let m = MemoryManager::new();
        let t0 = Instant::now();
        m.note_workspace_switch("a", t0);
        start(&m, &pid("a", "p"), ResourceKind::Agent, false, t0);
        start(&m, &pid("a", "q"), ResourceKind::Shell, false, t0);
        let tab = rid("a", "w", "t");
        show(&m, &tab, t0);
        m.note_hidden(&tab, t0);
        m.note_workspace_switch("b", t0);
        let now = t0 + Duration::from_secs(10 * 3600);
        assert!(!decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
        m.set_keep_awake("a", true);
        assert!(decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
        assert_eq!(m.keep_awake_workspaces(), vec!["a".to_string()]);
        m.set_keep_awake("a", false);
        assert!(!decide(&Policy::default(), &m.snapshot(Some("b"), now), now).is_empty());
    }
}
