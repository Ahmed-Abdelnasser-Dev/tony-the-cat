//! Memory manager: tracks hidden resources and executes policy actions.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Instant;

use tauri::{AppHandle, Runtime};

use super::policy::{
    Action, LifecycleState, ResourceId, ResourceKind, ResourceSnapshot, Signals,
};

#[derive(Debug)]
struct Tracked {
    kind: ResourceKind,
    state: LifecycleState,
    supports_freeze: bool,
    visible: bool,
    hidden_since: Option<Instant>,
    woken_at: Option<Instant>,
    audio: bool,
}

/// Registry of lifecycle-managed resources. Managed as Tauri state.
#[derive(Default)]
pub struct MemoryManager {
    inner: Mutex<HashMap<ResourceId, Tracked>>,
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

    pub fn forget_panes(&self, pane_ids: &[String]) {
        self.lock().retain(|id, _| !pane_ids.contains(&id.pane_id));
    }

    #[must_use]
    pub fn snapshot(&self, active_workspace: Option<&str>) -> Vec<ResourceSnapshot> {
        self.lock()
            .iter()
            .map(|(id, t)| ResourceSnapshot {
                id: id.clone(),
                kind: t.kind,
                state: t.state,
                signals: Signals {
                    visible: t.visible,
                    hidden_since: t.hidden_since,
                    audio: t.audio,
                    workspace_active: active_workspace == Some(id.workspace_id.as_str()),
                    woken_at: t.woken_at,
                    supports_freeze: t.supports_freeze,
                    ..Signals::default()
                },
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
        _ => {}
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
        let s = m.snapshot(None);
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
        let s = m.snapshot(None);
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
        assert!(decide(&Policy::default(), &m.snapshot(None), later).is_empty());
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
        for s in m.snapshot(Some("a")) {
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
        let s = m.snapshot(None);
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
        assert_eq!(m.snapshot(None)[0].signals.hidden_since, Some(first));
    }

    #[test]
    fn pane_hidden_except_keeps_the_kept_tab_visible() {
        let m = MemoryManager::new();
        let t0 = Instant::now();
        show(&m, &rid("a", "p", "t1"), t0);
        show(&m, &rid("a", "p", "t2"), t0);
        m.note_pane_hidden_except("p", Some("t2"), t0);
        for s in m.snapshot(None) {
            assert_eq!(s.signals.visible, s.id.sub_id.as_deref() == Some("t2"));
        }
    }
}
