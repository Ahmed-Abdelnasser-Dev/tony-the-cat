//! Memory manager: tracks hidden resources and executes policy actions.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::policy::{
    Action, LifecycleState, ResourceId, ResourceKind, ResourceSnapshot, Signals,
};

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
    pinned: bool,
    last_output: Option<Instant>,
    last_interaction: Option<Instant>,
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
        let mut map = self.lock();
        let t = map.entry(id).or_insert(Tracked {
            kind,
            state: LifecycleState::Awake,
            supports_freeze,
            visible: true,
            hidden_since: None,
            woken_at: None,
            audio: false,
            pinned: false,
            last_output: None,
            last_interaction: None,
        });
        let prev = t.state;
        if matches!(prev, LifecycleState::Frozen | LifecycleState::Asleep) {
            t.woken_at = Some(now);
        }
        t.visible = true;
        t.hidden_since = None;
        t.supports_freeze = supports_freeze;
        prev
    }

    pub fn note_hidden(&self, id: &ResourceId, now: Instant) {
        if let Some(t) = self.lock().get_mut(id) {
            mark_hidden(t, now);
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

    pub fn forget(&self, id: &ResourceId) {
        self.lock().remove(id);
    }

    /// Drops the inactive-since record of a removed Workspace.
    pub fn forget_workspace(&self, workspace_id: &str) {
        let mut ws = self.workspaces.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        ws.inactive_since.remove(workspace_id);
        if ws.active.as_deref() == Some(workspace_id) {
            ws.active = None;
        }
    }

    pub fn forget_panes(&self, pane_ids: &[String]) {
        self.lock().retain(|id, _| !pane_ids.contains(&id.pane_id));
    }

    /// Registers a started PTY Pane as Awake. A restart after sleep sets `woken_at`.
    /// `pinned` marks Never-auto Panes (Gemini/Codex, Claude without a session id).
    pub fn note_pty_started(&self, id: ResourceId, kind: ResourceKind, pinned: bool, now: Instant) {
        let mut map = self.lock();
        let t = map.entry(id).or_insert(Tracked {
            kind,
            state: LifecycleState::Awake,
            supports_freeze: false,
            visible: true,
            hidden_since: None,
            woken_at: None,
            audio: false,
            pinned,
            last_output: None,
            last_interaction: None,
        });
        if t.state == LifecycleState::Asleep {
            t.woken_at = Some(now);
        }
        t.kind = kind;
        t.state = LifecycleState::Awake;
        t.pinned = pinned;
        // A fresh start counts as activity so a just-opened Pane is not instantly idle.
        t.last_interaction = Some(now);
    }

    pub fn note_output(&self, pane_id: &str, now: Instant) {
        for (id, t) in self.lock().iter_mut() {
            if id.sub_id.is_none() && id.pane_id == pane_id {
                t.last_output = Some(now);
            }
        }
    }

    pub fn note_interaction(&self, pane_id: &str, now: Instant) {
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

    #[must_use]
    pub fn snapshot(&self, active_workspace: Option<&str>, now: Instant) -> Vec<ResourceSnapshot> {
        let inactive_since = self
            .workspaces
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .inactive_since
            .clone();
        self.lock()
            .iter()
            .map(|(id, t)| {
                let workspace_active = active_workspace == Some(id.workspace_id.as_str());
                let mut signals = Signals {
                    visible: t.visible,
                    hidden_since: t.hidden_since,
                    audio: t.audio,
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
                    signals.busy = t
                        .last_output
                        .is_some_and(|o| now.saturating_duration_since(o) < BUSY_WINDOW);
                    signals.pinned = t.pinned;
                }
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
    match snapshot.kind {
        ResourceKind::BrowserTab => {
            let Some(tab_id) = snapshot.id.sub_id.as_deref() else {
                return;
            };
            let pane_id = &snapshot.id.pane_id;
            match action {
                Action::Sleep(_) => crate::browser::sleep_tab(app, pane_id, tab_id),
                Action::Freeze(_) => {
                    // Asynchronous: the browser marks the tab Frozen (or flags audio)
                    // from the suspend completion callback, not here.
                    let _ = crate::browser::freeze_tab(app, pane_id, tab_id);
                }
            }
        }
        ResourceKind::Agent | ResourceKind::Shell => {
            if matches!(action, Action::Sleep(_)) {
                sleep_pty(app, snapshot);
            }
        }
        _ => {}
    }
}

/// Closes an idle background PTY Pane. The terminal history file is kept, so the
/// Pane replays (shell) or resumes (Claude) when its Workspace becomes active again.
fn sleep_pty<R: Runtime>(app: &AppHandle<R>, snapshot: &ResourceSnapshot) {
    let (Some(state), Some(mem)) = (
        app.try_state::<crate::AppState>(),
        app.try_state::<MemoryManager>(),
    ) else {
        return;
    };
    let pane_id = &snapshot.id.pane_id;
    // Slow process scan first, with no locks held. Only a shell that is a candidate.
    let has_child = snapshot.kind == ResourceKind::Shell && state.pty.has_active_child(pane_id);
    // Re-check and close under the cockpit lock: switch_workspace needs the same lock, so a
    // switch-back happens strictly before (we abort) or after (the mount respawns the PTY).
    let closed = {
        let Ok(mut m) = state.manager.lock() else {
            return;
        };
        if !should_sleep_pty(m.is_pane_active(pane_id), snapshot.kind, has_child) {
            return;
        }
        let closed = state.pty.close(pane_id);
        m.set_pane_running(pane_id, false);
        closed
    };
    mem.note_state(&snapshot.id, LifecycleState::Asleep);
    // A process that had already exited is marked Asleep silently: nothing was slept.
    if closed {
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
}
