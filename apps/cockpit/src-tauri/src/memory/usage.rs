//! Tony usage model: per-Workspace and per-Pane private memory, built from a sample.

use std::time::Instant;

use serde::Serialize;

use super::measure::{ProcUsage, UsageSample};
use super::policy::{LifecycleState, ResourceKind, ResourceSnapshot};
use crate::cockpit::{CockpitManager, DesktopPane, DesktopWorkspace, PaneKind};

#[derive(Clone, Debug, Serialize)]
pub struct PaneUsage {
    pub id: String,
    pub title: String,
    /// "agent" | "terminal" | "webpage" | "editor" | "files" | "system"
    pub kind: String,
    /// "working" | "waiting" | "asleep" | "live"
    pub state: String,
    pub bytes: u64,
    pub processes: Vec<ProcUsage>,
    pub tabs_live: u32,
    pub tabs_asleep: u32,
}

#[derive(Clone, Debug, Serialize)]
pub struct WorkspaceUsage {
    pub id: String,
    pub name: String,
    pub active: bool,
    pub asleep: bool,
    pub keep_awake: bool,
    pub bytes: u64,
    pub panes: Vec<PaneUsage>,
}

#[derive(Clone, Debug, Serialize)]
pub struct TonyUsage {
    pub total_bytes: u64,
    pub saved_bytes: u64,
    pub app_core_bytes: u64,
    pub app_core: Vec<ProcUsage>,
    pub workspaces: Vec<WorkspaceUsage>,
    pub sampled_ms_ago: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct IdleBlocker {
    pub pane_id: String,
    pub title: String,
    /// "agent_working" | "process_running" | "agent_not_resumable" | "audio_playing" | "keep_awake"
    pub reason: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct MakeIdleResult {
    pub slept: bool,
    pub blockers: Vec<IdleBlocker>,
}

fn is_tab_of(r: &ResourceSnapshot, ws: &str, pane: &str) -> bool {
    r.kind == ResourceKind::BrowserTab && r.id.workspace_id == ws && r.id.pane_id == pane
}

fn pane_usage(
    ws: &DesktopWorkspace,
    pane: &DesktopPane,
    snapshot: &[ResourceSnapshot],
    sample: &UsageSample,
) -> PaneUsage {
    let (kind, state) = match &pane.kind {
        PaneKind::Terminal { .. } | PaneKind::Agent { .. } => {
            let kind = if matches!(pane.kind, PaneKind::Agent { .. }) { "agent" } else { "terminal" };
            let state = if !pane.running {
                "asleep"
            } else if snapshot
                .iter()
                .any(|r| r.id.pane_id == pane.id && r.id.sub_id.is_none() && r.signals.busy)
            {
                "working"
            } else {
                "waiting"
            };
            (kind, state)
        }
        PaneKind::Webpage { .. } => ("webpage", "live"),
        PaneKind::Editor { .. } => ("editor", "live"),
        PaneKind::Files => ("files", "live"),
        PaneKind::System => ("system", "live"),
    };
    // A Pane that is not running reports nothing, never a stale measurement.
    let processes = if state == "asleep" {
        Vec::new()
    } else {
        sample.pane_processes.get(&pane.id).cloned().unwrap_or_default()
    };
    let mut tabs_live = 0;
    let mut tabs_asleep = 0;
    for r in snapshot.iter().filter(|r| is_tab_of(r, &ws.id, &pane.id)) {
        if r.state == LifecycleState::Asleep {
            tabs_asleep += 1;
        } else {
            tabs_live += 1;
        }
    }
    PaneUsage {
        id: pane.id.clone(),
        title: pane.title.clone(),
        kind: kind.into(),
        state: state.into(),
        bytes: processes.iter().map(|p| p.bytes).sum(),
        processes,
        tabs_live,
        tabs_asleep,
    }
}

/// Inactive, with no running PTY Pane and no Awake or Frozen tab.
fn workspace_asleep(ws: &DesktopWorkspace, active: bool, snapshot: &[ResourceSnapshot]) -> bool {
    !active
        && !ws.panes.iter().any(|p| p.kind.is_pty() && p.running)
        && !snapshot.iter().any(|r| {
            r.kind == ResourceKind::BrowserTab
                && r.id.workspace_id == ws.id
                && r.state != LifecycleState::Asleep
        })
}

/// Ids of the asleep Workspaces, in Workspace order.
#[must_use]
pub fn asleep_workspace_ids(cockpit: &CockpitManager, snapshot: &[ResourceSnapshot]) -> Vec<String> {
    let active = cockpit.active_workspace_id();
    cockpit
        .workspaces()
        .iter()
        .filter(|w| workspace_asleep(w, active == Some(w.id.as_str()), snapshot))
        .map(|w| w.id.clone())
        .collect()
}

#[must_use]
pub fn build_usage(
    cockpit: &CockpitManager,
    snapshot: &[ResourceSnapshot],
    sample: &UsageSample,
    saved: u64,
    now: Instant,
) -> TonyUsage {
    let active = cockpit.active_workspace_id();
    let workspaces: Vec<WorkspaceUsage> = cockpit
        .workspaces()
        .iter()
        .map(|ws| {
            let is_active = active == Some(ws.id.as_str());
            let panes: Vec<PaneUsage> =
                ws.panes.iter().map(|p| pane_usage(ws, p, snapshot, sample)).collect();
            WorkspaceUsage {
                id: ws.id.clone(),
                name: ws.name.clone(),
                active: is_active,
                asleep: workspace_asleep(ws, is_active, snapshot),
                keep_awake: ws.keep_awake,
                bytes: panes.iter().map(|p| p.bytes).sum(),
                panes,
            }
        })
        .collect();
    let app_core_bytes: u64 = sample.app_core.iter().map(|p| p.bytes).sum();
    TonyUsage {
        total_bytes: app_core_bytes + workspaces.iter().map(|w| w.bytes).sum::<u64>(),
        saved_bytes: saved,
        app_core_bytes,
        app_core: sample.app_core.clone(),
        workspaces,
        sampled_ms_ago: sample.taken_at.map(|t| {
            u64::try_from(now.saturating_duration_since(t).as_millis()).unwrap_or(u64::MAX)
        }),
    }
}

/// The single blocker of a Keep awake Workspace (no Pane; the title is the Workspace name).
#[must_use]
pub fn keep_awake_blocker(workspace_name: &str) -> IdleBlocker {
    IdleBlocker {
        pane_id: String::new(),
        title: workspace_name.to_owned(),
        reason: "keep_awake".into(),
    }
}

/// What stops "Make idle" without force: busy agents, agents that cannot resume
/// (pinned: Codex, Gemini, Claude without a session id), shells running a child program
/// and tabs or editor Panes playing audio. `resources` are one Workspace's snapshots; `has_child` is only
/// asked for awake shells. A Keep awake Workspace is handled before this (it pins every
/// resource, which would otherwise read as "not resumable").
/// Editor Panes are tracked only while they play.
pub fn idle_blockers(
    resources: &[ResourceSnapshot],
    title_of: impl Fn(&str) -> String,
    has_child: impl Fn(&str) -> bool,
) -> Vec<IdleBlocker> {
    resources
        .iter()
        .filter(|r| r.state != LifecycleState::Asleep)
        .filter_map(|r| {
            let reason = match r.kind {
                ResourceKind::Agent if r.id.sub_id.is_none() && r.signals.busy => "agent_working",
                ResourceKind::Agent if r.id.sub_id.is_none() && r.signals.pinned => {
                    "agent_not_resumable"
                }
                ResourceKind::Shell if r.id.sub_id.is_none() && has_child(&r.id.pane_id) => {
                    "process_running"
                }
                ResourceKind::BrowserTab | ResourceKind::Editor if r.signals.audio => {
                    "audio_playing"
                }
                _ => return None,
            };
            Some(IdleBlocker {
                pane_id: r.id.pane_id.clone(),
                title: title_of(&r.id.pane_id),
                reason: reason.into(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cockpit::{AgentKind, CockpitManager, PaneKind};
    use crate::memory::measure::{ProcUsage, UsageSample};
    use crate::memory::{LifecycleState, ResourceId, ResourceKind, ResourceSnapshot, Signals};
    use std::time::{Duration, Instant};
    use tony_daemon::persistence::WorkspaceConfigStore;

    fn fixture() -> (tempfile::TempDir, CockpitManager, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = WorkspaceConfigStore::new(dir.path().join("workspaces.toml"));
        let mut mgr = CockpitManager::load(store).unwrap();
        let ws = mgr.workspaces()[0].id.clone();
        mgr.switch_workspace(&ws).unwrap();
        (dir, mgr, ws)
    }

    fn pu(bytes: u64) -> ProcUsage {
        ProcUsage { pid: 1, name: "x".into(), bytes }
    }

    fn snap(
        ws: &str,
        pane: &str,
        sub: Option<&str>,
        kind: ResourceKind,
        state: LifecycleState,
        busy: bool,
    ) -> ResourceSnapshot {
        ResourceSnapshot {
            id: ResourceId {
                workspace_id: ws.into(),
                pane_id: pane.into(),
                sub_id: sub.map(str::to_owned),
            },
            kind,
            state,
            signals: Signals { busy, ..Signals::default() },
        }
    }

    fn pane<'a>(u: &'a TonyUsage, ws: &str, pane: &str) -> &'a PaneUsage {
        u.workspaces
            .iter()
            .find(|w| w.id == ws)
            .unwrap()
            .panes
            .iter()
            .find(|p| p.id == pane)
            .unwrap()
    }

    #[test]
    fn asleep_pty_pane_reports_zero_and_asleep() {
        let (_d, mgr, ws) = fixture();
        let mut sample = UsageSample::default();
        // Stale numbers for a Pane that is not running must not show.
        sample.pane_processes.insert("pane-1".into(), vec![pu(100)]);
        let u = build_usage(&mgr, &[], &sample, 0, Instant::now());
        let p = pane(&u, &ws, "pane-1");
        assert_eq!(p.state, "asleep");
        assert_eq!(p.kind, "terminal");
        assert_eq!(p.bytes, 0);
        assert!(p.processes.is_empty());
    }

    #[test]
    fn busy_agent_is_working_idle_is_waiting() {
        let (_d, mut mgr, ws) = fixture();
        let (agent, _) = mgr
            .open_or_focus_pane(&ws, PaneKind::Agent { agent: AgentKind::Claude }, false, None)
            .unwrap();
        mgr.set_pane_running(&agent.id, true);
        let mut sample = UsageSample::default();
        sample.pane_processes.insert(agent.id.clone(), vec![pu(300), pu(50)]);
        let s = |busy| {
            vec![snap(&ws, &agent.id, None, ResourceKind::Agent, LifecycleState::Awake, busy)]
        };
        let now = Instant::now();
        let u = build_usage(&mgr, &s(true), &sample, 0, now);
        assert_eq!(pane(&u, &ws, &agent.id).state, "working");
        assert_eq!(pane(&u, &ws, &agent.id).kind, "agent");
        assert_eq!(pane(&u, &ws, &agent.id).bytes, 350);
        let u = build_usage(&mgr, &s(false), &sample, 0, now);
        assert_eq!(pane(&u, &ws, &agent.id).state, "waiting");
    }

    #[test]
    fn workspace_asleep_only_when_nothing_live() {
        let (dir, mut mgr, ws1) = fixture();
        let (web, _) = mgr
            .open_or_focus_pane(&ws1, PaneKind::Webpage { url: "http://x".into() }, true, None)
            .unwrap();
        // Creating a Workspace makes it active, so ws1 becomes inactive.
        mgr.create_workspace(dir.path(), Some("Other")).unwrap();
        let active = mgr.active_workspace_id().unwrap().to_owned();
        let sample = UsageSample::default();
        let now = Instant::now();
        let asleep = |u: &TonyUsage, id: &str| u.workspaces.iter().find(|w| w.id == id).unwrap().asleep;

        let u = build_usage(&mgr, &[], &sample, 0, now);
        assert!(asleep(&u, &ws1));
        assert!(!asleep(&u, &active), "an active Workspace is never asleep");

        let tab = |state| snap(&ws1, &web.id, Some("t"), ResourceKind::BrowserTab, state, false);
        for (state, expect) in [
            (LifecycleState::Awake, false),
            (LifecycleState::Frozen, false),
            (LifecycleState::Asleep, true),
        ] {
            let u = build_usage(&mgr, &[tab(state)], &sample, 0, now);
            assert_eq!(asleep(&u, &ws1), expect, "{state:?}");
        }

        mgr.set_pane_running("pane-1", true);
        let u = build_usage(&mgr, &[], &sample, 0, now);
        assert!(!asleep(&u, &ws1), "a running PTY keeps the Workspace awake");
    }

    #[test]
    fn totals_sum_panes_and_app_core() {
        let (_d, mut mgr, ws) = fixture();
        let (agent, _) = mgr
            .open_or_focus_pane(&ws, PaneKind::Agent { agent: AgentKind::Claude }, false, None)
            .unwrap();
        mgr.set_pane_running("pane-1", true);
        mgr.set_pane_running(&agent.id, true);
        let mut sample = UsageSample::default();
        sample.pane_processes.insert("pane-1".into(), vec![pu(10)]);
        sample.pane_processes.insert(agent.id.clone(), vec![pu(20), pu(5)]);
        sample.app_core = vec![pu(1000), pu(500)];
        sample.taken_at = Some(Instant::now());
        let now = sample.taken_at.unwrap() + Duration::from_millis(2500);
        let u = build_usage(&mgr, &[], &sample, 77, now);
        assert_eq!(u.workspaces[0].bytes, 35);
        assert_eq!(u.app_core_bytes, 1500);
        assert_eq!(u.total_bytes, 1535);
        assert_eq!(u.saved_bytes, 77);
        assert_eq!(u.app_core.len(), 2);
        assert_eq!(u.sampled_ms_ago, Some(2500));
        assert_eq!(build_usage(&mgr, &[], &UsageSample::default(), 0, now).sampled_ms_ago, None);
    }

    #[test]
    fn webpage_pane_counts_live_and_asleep_tabs() {
        let (_d, mut mgr, ws) = fixture();
        let (web, _) = mgr
            .open_or_focus_pane(&ws, PaneKind::Webpage { url: "http://x".into() }, true, None)
            .unwrap();
        let tab = |sub, state| snap(&ws, &web.id, Some(sub), ResourceKind::BrowserTab, state, false);
        let snaps = [
            tab("a", LifecycleState::Awake),
            tab("b", LifecycleState::Frozen),
            tab("c", LifecycleState::Asleep),
            // A tab of another Pane must not count.
            snap(&ws, "other", Some("z"), ResourceKind::BrowserTab, LifecycleState::Awake, false),
        ];
        let u = build_usage(&mgr, &snaps, &UsageSample::default(), 0, Instant::now());
        let p = pane(&u, &ws, &web.id);
        assert_eq!((p.tabs_live, p.tabs_asleep), (2, 1));
        assert_eq!(p.kind, "webpage");
        assert_eq!(p.state, "live");
    }

    fn titles(id: &str) -> String {
        format!("title-{id}")
    }

    #[test]
    fn busy_agent_blocks_idle_without_force() {
        let s = [snap("w", "a", None, ResourceKind::Agent, LifecycleState::Awake, true)];
        let b = idle_blockers(&s, titles, |_| false);
        assert_eq!(b.len(), 1);
        assert_eq!((b[0].pane_id.as_str(), b[0].reason.as_str()), ("a", "agent_working"));
        assert_eq!(b[0].title, "title-a");
    }

    #[test]
    fn shell_with_child_blocks() {
        let s = [snap("w", "s", None, ResourceKind::Shell, LifecycleState::Awake, false)];
        let b = idle_blockers(&s, titles, |p| p == "s");
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].reason, "process_running");
    }

    #[test]
    fn non_resumable_agent_blocks_idle_without_force() {
        let mut a = snap("w", "a", None, ResourceKind::Agent, LifecycleState::Awake, false);
        a.signals.pinned = true;
        let b = idle_blockers(&[a], titles, |_| false);
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].reason, "agent_not_resumable");
    }

    #[test]
    fn audio_tab_blocks_idle_with_pane_title() {
        let mut t = snap("w", "web", Some("1"), ResourceKind::BrowserTab, LifecycleState::Awake, false);
        t.signals.audio = true;
        let mut quiet = snap("w", "web", Some("2"), ResourceKind::BrowserTab, LifecycleState::Awake, false);
        quiet.signals.audio = false;
        let b = idle_blockers(&[t.clone(), quiet], titles, |_| false);
        assert_eq!(b.len(), 1);
        assert_eq!((b[0].reason.as_str(), b[0].title.as_str()), ("audio_playing", "title-web"));
        t.state = LifecycleState::Asleep;
        assert!(idle_blockers(&[t], titles, |_| false).is_empty());
    }

    #[test]
    fn a_playing_editor_pane_blocks_idle() {
        let mut e = snap("w", "e", None, ResourceKind::Editor, LifecycleState::Awake, false);
        e.signals.audio = true;
        let b = idle_blockers(&[e], titles, |_| false);
        assert_eq!((b.len(), b[0].reason.as_str()), (1, "audio_playing"));
    }

    #[test]
    fn keep_awake_workspace_yields_single_blocker() {
        let b = keep_awake_blocker("Proj");
        assert_eq!((b.pane_id.as_str(), b.title.as_str(), b.reason.as_str()), ("", "Proj", "keep_awake"));
    }

    #[test]
    fn quiet_workspace_has_no_blockers() {
        let s = [
            snap("w", "a", None, ResourceKind::Agent, LifecycleState::Awake, false),
            snap("w", "s", None, ResourceKind::Shell, LifecycleState::Awake, false),
            // Already asleep: never a blocker, and the child probe is not even asked.
            snap("w", "x", None, ResourceKind::Agent, LifecycleState::Asleep, true),
            snap("w", "y", None, ResourceKind::Shell, LifecycleState::Asleep, false),
            snap("w", "t", Some("1"), ResourceKind::BrowserTab, LifecycleState::Awake, true),
        ];
        assert!(idle_blockers(&s, titles, |_| false).is_empty());
        // The probe answering true for an already-asleep shell changes nothing.
        assert!(idle_blockers(&s, titles, |p| p == "y").is_empty());
    }
}
