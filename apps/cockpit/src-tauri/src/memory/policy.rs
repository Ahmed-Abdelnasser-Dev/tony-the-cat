//! Pure memory policy: given resource snapshots, decide which to freeze or sleep.

use std::time::{Duration, Instant};

const MIB: u64 = 1024 * 1024;
const COST_FACTOR_MIN: f64 = 0.25;
const COST_FACTOR_MAX: f64 = 2.0;
const INACTIVE_WORKSPACE_FACTOR: f64 = 0.5;

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ResourceId {
    pub workspace_id: String,
    pub pane_id: String,
    pub sub_id: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ResourceKind {
    BrowserTab,
    Agent,
    Shell,
    Editor,
    Files,
    System,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LifecycleState {
    Awake,
    Frozen,
    Asleep,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum LossClass {
    Free,
    Cheap,
    Resumable,
    NeverAuto,
}

#[derive(Clone, Debug, Default)]
pub struct Signals {
    pub visible: bool,
    pub hidden_since: Option<Instant>,
    pub last_interaction: Option<Instant>,
    pub last_output: Option<Instant>,
    pub busy: bool,
    pub dirty: bool,
    pub audio: bool,
    pub pinned: bool,
    pub workspace_active: bool,
    pub woken_at: Option<Instant>,
    pub measured_bytes: Option<u64>,
    pub supports_freeze: bool,
}

#[derive(Clone, Debug)]
pub struct ResourceSnapshot {
    pub id: ResourceId,
    pub kind: ResourceKind,
    pub state: LifecycleState,
    pub signals: Signals,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    Freeze(ResourceId),
    Sleep(ResourceId),
}

#[derive(Clone, Debug)]
pub struct Policy {
    pub freeze_after: Duration,
    pub cheap_sleep_after: Duration,
    pub resumable_sleep_after: Duration,
    pub wake_grace: Duration,
    pub reference_bytes: u64,
}

impl Default for Policy {
    fn default() -> Self {
        Self {
            freeze_after: Duration::from_secs(5),
            cheap_sleep_after: Duration::from_secs(30 * 60),
            resumable_sleep_after: Duration::from_secs(60 * 60),
            wake_grace: Duration::from_secs(2 * 60),
            reference_bytes: 300 * MIB,
        }
    }
}

pub fn loss_class(kind: ResourceKind, s: &Signals) -> LossClass {
    if s.pinned {
        return LossClass::NeverAuto;
    }
    match kind {
        ResourceKind::BrowserTab => {
            if s.audio {
                LossClass::NeverAuto
            } else {
                LossClass::Cheap
            }
        }
        ResourceKind::Files | ResourceKind::System => LossClass::Free,
        ResourceKind::Editor => {
            if s.dirty {
                LossClass::NeverAuto
            } else {
                LossClass::Free
            }
        }
        ResourceKind::Agent | ResourceKind::Shell => {
            if s.busy {
                LossClass::NeverAuto
            } else {
                LossClass::Resumable
            }
        }
    }
}

fn sleep_rank(kind: ResourceKind) -> u8 {
    match kind {
        ResourceKind::BrowserTab => 0,
        ResourceKind::Files => 1,
        ResourceKind::System => 2,
        ResourceKind::Editor => 3,
        ResourceKind::Shell => 4,
        ResourceKind::Agent => 5,
    }
}

fn scaled(base: Duration, policy: &Policy, s: &Signals) -> Duration {
    let cost = match s.measured_bytes {
        Some(b) if b > 0 => (policy.reference_bytes as f64 / b as f64)
            .clamp(COST_FACTOR_MIN, COST_FACTOR_MAX),
        // A 0-byte reading is a failed read: treat as unmeasured.
        Some(_) | None => 1.0,
    };
    let ws = if s.workspace_active {
        1.0
    } else {
        INACTIVE_WORKSPACE_FACTOR
    };
    base.mul_f64(cost * ws)
}

pub fn decide(policy: &Policy, resources: &[ResourceSnapshot], now: Instant) -> Vec<Action> {
    let mut freezes = Vec::new();
    let mut sleeps: Vec<(u8, ResourceId)> = Vec::new();

    for r in resources {
        let s = &r.signals;
        let class = loss_class(r.kind, s);
        if s.visible || class == LossClass::NeverAuto || r.state == LifecycleState::Asleep {
            continue;
        }
        if let Some(w) = s.woken_at {
            if now.saturating_duration_since(w) < policy.wake_grace {
                continue;
            }
        }
        // Never shown (no hidden_since) counts as hidden forever.
        let hidden_for = s
            .hidden_since
            .map_or(Duration::MAX, |h| now.saturating_duration_since(h));

        match class {
            LossClass::Free => {
                if hidden_for >= policy.freeze_after {
                    sleeps.push((sleep_rank(r.kind), r.id.clone()));
                }
            }
            LossClass::Cheap => {
                if hidden_for >= scaled(policy.cheap_sleep_after, policy, s) {
                    sleeps.push((sleep_rank(r.kind), r.id.clone()));
                } else if r.state == LifecycleState::Awake
                    && s.supports_freeze
                    && hidden_for >= policy.freeze_after
                {
                    freezes.push(Action::Freeze(r.id.clone()));
                }
            }
            LossClass::Resumable => {
                let latest = [s.hidden_since, s.last_interaction, s.last_output]
                    .into_iter()
                    .flatten()
                    .max();
                let idle_for = latest.map_or(Duration::MAX, |t| now.saturating_duration_since(t));
                if idle_for >= scaled(policy.resumable_sleep_after, policy, s) {
                    sleeps.push((sleep_rank(r.kind), r.id.clone()));
                }
            }
            LossClass::NeverAuto => unreachable!("filtered above"),
        }
    }

    sleeps.sort_by_key(|(rank, _)| *rank); // stable
    freezes
        .into_iter()
        .chain(sleeps.into_iter().map(|(_, id)| Action::Sleep(id)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: u64 = 60;

    fn id(n: &str) -> ResourceId {
        ResourceId {
            workspace_id: "w".into(),
            pane_id: n.into(),
            sub_id: None,
        }
    }

    fn snap(kind: ResourceKind, state: LifecycleState, signals: Signals) -> ResourceSnapshot {
        ResourceSnapshot { id: id("p"), kind, state, signals }
    }

    fn snap_id(n: &str, kind: ResourceKind, state: LifecycleState, signals: Signals) -> ResourceSnapshot {
        ResourceSnapshot { id: id(n), kind, state, signals }
    }

    /// Fixed "now" far enough from the clock origin that subtraction never underflows.
    fn now() -> Instant {
        Instant::now() + Duration::from_secs(1000 * 3600)
    }

    fn ago(now: Instant, secs: u64) -> Instant {
        now - Duration::from_secs(secs)
    }

    fn hidden(now: Instant, secs: u64) -> Signals {
        Signals {
            hidden_since: Some(ago(now, secs)),
            workspace_active: true,
            supports_freeze: true,
            ..Default::default()
        }
    }

    fn run(res: &[ResourceSnapshot], now: Instant) -> Vec<Action> {
        decide(&Policy::default(), res, now)
    }

    #[test]
    fn visible_resources_are_never_touched() {
        let n = now();
        let mut s = hidden(n, 3600);
        s.visible = true;
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn tab_hidden_under_freeze_after_is_untouched() {
        let n = now();
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 4));
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn tab_hidden_past_freeze_after_freezes_when_supported() {
        let n = now();
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 6));
        assert_eq!(run(&[r], n), vec![Action::Freeze(id("p"))]);

        let mut s = hidden(n, 6);
        s.supports_freeze = false;
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn frozen_tab_is_not_refrozen() {
        let n = now();
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Frozen, hidden(n, 6));
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn tab_sleeps_after_cheap_threshold() {
        let n = now();
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 31 * MIN));
        assert_eq!(run(&[r], n), vec![Action::Sleep(id("p"))]);
    }

    #[test]
    fn inactive_workspace_halves_cheap_threshold() {
        let n = now();
        let mut s = hidden(n, 16 * MIN);
        s.workspace_active = false;
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![Action::Sleep(id("p"))]);

        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 16 * MIN));
        assert_eq!(run(&[r], n), vec![Action::Freeze(id("p"))]);
    }

    #[test]
    fn expensive_resource_sleeps_sooner() {
        let n = now();
        let mut s = hidden(n, 16 * MIN);
        s.measured_bytes = Some(1200 * MIB);
        let r = snap(ResourceKind::Agent, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![Action::Sleep(id("p"))]);

        let mut s = hidden(n, 16 * MIN);
        s.measured_bytes = Some(50 * MIB);
        let r = snap(ResourceKind::Agent, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn audio_pinned_dirty_busy_are_never_auto() {
        let n = now();
        let ten_h = 10 * 3600;
        let mut audio = hidden(n, ten_h);
        audio.audio = true;
        let mut pinned = hidden(n, ten_h);
        pinned.pinned = true;
        let mut dirty = hidden(n, ten_h);
        dirty.dirty = true;
        let mut busy = hidden(n, ten_h);
        busy.busy = true;
        let cases = [
            snap(ResourceKind::BrowserTab, LifecycleState::Awake, audio),
            snap(ResourceKind::Files, LifecycleState::Awake, pinned),
            snap(ResourceKind::Editor, LifecycleState::Awake, dirty),
            snap(ResourceKind::Agent, LifecycleState::Awake, busy),
        ];
        for c in cases {
            assert_eq!(run(&[c.clone()], n), vec![], "{:?}", c.kind);
        }
    }

    #[test]
    fn wake_grace_blocks_resleep() {
        let n = now();
        let mut s = hidden(n, 10 * 3600);
        s.woken_at = Some(ago(n, 30));
        let r = snap(ResourceKind::BrowserTab, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn resumable_idle_counts_latest_activity() {
        let n = now();
        let mut s = hidden(n, 2 * 3600);
        s.last_output = Some(ago(n, 10 * MIN));
        let r = snap(ResourceKind::Shell, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![]);
    }

    #[test]
    fn actions_ordered_freeze_then_cheapest_sleep() {
        let n = now();
        let res = [
            snap_id("agent", ResourceKind::Agent, LifecycleState::Awake, hidden(n, 2 * 3600)),
            snap_id("tab-sleep", ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 31 * MIN)),
            snap_id("tab-freeze", ResourceKind::BrowserTab, LifecycleState::Awake, hidden(n, 6)),
            snap_id("files", ResourceKind::Files, LifecycleState::Awake, hidden(n, 60)),
        ];
        assert_eq!(
            run(&res, n),
            vec![
                Action::Freeze(id("tab-freeze")),
                Action::Sleep(id("tab-sleep")),
                Action::Sleep(id("files")),
                Action::Sleep(id("agent")),
            ]
        );
    }

    #[test]
    fn zero_measurement_is_treated_as_unmeasured() {
        let n = now();
        let mut s = hidden(n, 61 * MIN);
        s.measured_bytes = Some(0);
        let r = snap(ResourceKind::Agent, LifecycleState::Awake, s);
        assert_eq!(run(&[r], n), vec![Action::Sleep(id("p"))]);
    }
}
