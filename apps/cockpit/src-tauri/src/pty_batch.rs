//! Joins small pieces of terminal output, so the window gets a few larger messages.

use std::collections::HashMap;
use std::time::{Duration, Instant};

/// At most about 30 messages a second per Pane.
pub const BATCH_INTERVAL: Duration = Duration::from_millis(33);
/// A batch never holds more than this.
pub const BATCH_MAX_BYTES: usize = 64 * 1024;

/// Output of one Pane, in order. `end` is the position of its last byte in that session.
#[derive(Debug, PartialEq, Eq)]
pub struct Batch {
    pub pane_id: String,
    pub data: Vec<u8>,
    pub session: u64,
    pub end: u64,
}

struct Waiting {
    data: Vec<u8>,
    session: u64,
    end: u64,
    last_sent: Instant,
}

impl Waiting {
    fn due(&self) -> Instant {
        self.last_sent + BATCH_INTERVAL
    }

    /// Takes the oldest `len` waiting bytes.
    fn take(&mut self, pane_id: &str, len: usize) -> Batch {
        let rest = self.data.split_off(len);
        let data = std::mem::replace(&mut self.data, rest);
        Batch {
            pane_id: pane_id.to_string(),
            data,
            session: self.session,
            end: self.end - self.data.len() as u64,
        }
    }
}

/// Holds back output that follows closely on earlier output of the same Pane.
#[derive(Default)]
pub struct OutputBatcher {
    panes: HashMap<String, Waiting>,
}

impl OutputBatcher {
    /// Adds output and returns what must be sent now: the first output after a quiet
    /// moment (so typing is never delayed), full batches, and the rest of an old session.
    pub fn push(&mut self, pane_id: &str, data: &[u8], session: u64, end: u64, now: Instant) -> Vec<Batch> {
        self.panes.retain(|id, w| id == pane_id || !w.data.is_empty() || w.due() > now);
        let mut out = Vec::new();
        if self.panes.get(pane_id).is_some_and(|w| w.session != session) {
            out.extend(self.finish(pane_id));
        }
        let quiet = self.panes.get(pane_id).is_none_or(|w| w.data.is_empty() && w.due() <= now);
        let waiting = self.panes.entry(pane_id.to_string()).or_insert_with(|| Waiting {
            data: Vec::new(),
            session,
            end,
            last_sent: now,
        });
        waiting.data.extend_from_slice(data);
        waiting.end = end;
        while waiting.data.len() >= BATCH_MAX_BYTES {
            out.push(waiting.take(pane_id, BATCH_MAX_BYTES));
            waiting.last_sent = now;
        }
        if quiet && !waiting.data.is_empty() {
            let all = waiting.data.len();
            out.push(waiting.take(pane_id, all));
            waiting.last_sent = now;
        }
        out
    }

    /// When `take_due` has something to return next.
    pub fn next_due(&self) -> Option<Instant> {
        self.panes.values().filter(|w| !w.data.is_empty()).map(Waiting::due).min()
    }

    pub fn take_due(&mut self, now: Instant) -> Vec<Batch> {
        let mut out = Vec::new();
        for (pane_id, w) in &mut self.panes {
            if !w.data.is_empty() && w.due() <= now {
                let all = w.data.len();
                out.push(w.take(pane_id, all));
                w.last_sent = now;
            }
        }
        out
    }

    /// The rest of a Pane's output, when its program ended. Forgets the Pane.
    pub fn finish(&mut self, pane_id: &str) -> Option<Batch> {
        let mut w = self.panes.remove(pane_id)?;
        let all = w.data.len();
        (all > 0).then(|| w.take(pane_id, all))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: Duration = Duration::from_millis(1);

    fn batch(pane: &str, data: &[u8], session: u64, end: u64) -> Batch {
        Batch { pane_id: pane.into(), data: data.to_vec(), session, end }
    }

    #[test]
    fn first_output_is_immediate() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        assert_eq!(b.push("p", b"a", 1, 1, t), [batch("p", b"a", 1, 1)]);
        assert_eq!(b.next_due(), None);
        // The same after a quiet moment.
        assert_eq!(b.push("p", b"b", 1, 2, t + BATCH_INTERVAL), [batch("p", b"b", 1, 2)]);
        assert_eq!(b.next_due(), None);
    }

    #[test]
    fn later_output_waits() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"a", 1, 1, t);
        assert_eq!(b.push("p", b"b", 1, 2, t + 5 * MS), []);
        assert_eq!(b.next_due(), Some(t + BATCH_INTERVAL));
        assert_eq!(b.take_due(t + BATCH_INTERVAL - MS), []);
        assert_eq!(b.take_due(t + BATCH_INTERVAL), [batch("p", b"b", 1, 2)]);
        assert_eq!(b.next_due(), None);
    }

    #[test]
    fn joins_in_order() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"-", 1, 1, t);
        for (i, c) in [b"a", b"b", b"c"].into_iter().enumerate() {
            assert_eq!(b.push("p", c, 1, 2 + i as u64, t + MS), []);
        }
        assert_eq!(b.take_due(t + BATCH_INTERVAL), [batch("p", b"abc", 1, 4)]);
    }

    #[test]
    fn size_cap_sends_early() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"-", 1, 1, t);
        let sent: Vec<u8> = (0..70 * 1024_u32).map(|i| (i % 251) as u8).collect();
        let mut got = Vec::new();
        let mut end = 1;
        for chunk in sent.chunks(4096) {
            end += chunk.len() as u64;
            got.extend(b.push("p", chunk, 1, end, t + MS));
        }
        assert_eq!(got.len(), 1, "the cap was reached once");
        got.extend(b.take_due(t + 2 * BATCH_INTERVAL));
        let mut position = 1;
        for g in &got {
            assert!(g.data.len() <= BATCH_MAX_BYTES);
            position += g.data.len() as u64;
            assert_eq!(g.end, position, "end is the position of the batch's last byte");
        }
        assert_eq!(got.into_iter().flat_map(|g| g.data).collect::<Vec<_>>(), sent);
    }

    #[test]
    fn new_session_flushes_old() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"a", 1, 1, t);
        b.push("p", b"b", 1, 2, t + MS);
        assert_eq!(
            b.push("p", b"new", 2, 3, t + 2 * MS),
            [batch("p", b"b", 1, 2), batch("p", b"new", 2, 3)]
        );
    }

    #[test]
    fn panes_are_independent() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"a", 1, 1, t);
        b.push("p", b"b", 1, 2, t + MS);
        assert_eq!(b.push("q", b"x", 9, 1, t + 2 * MS), [batch("q", b"x", 9, 1)]);
        b.push("q", b"y", 9, 2, t + 3 * MS);
        assert_eq!(b.take_due(t + BATCH_INTERVAL), [batch("p", b"b", 1, 2)]);
        assert_eq!(b.next_due(), Some(t + 2 * MS + BATCH_INTERVAL));
    }

    #[test]
    fn finish_returns_rest_and_forgets() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("p", b"a", 1, 1, t);
        b.push("p", b"b", 1, 2, t + MS);
        assert_eq!(b.finish("p"), Some(batch("p", b"b", 1, 2)));
        assert_eq!(b.next_due(), None);
        assert_eq!(b.finish("p"), None);
        assert!(b.panes.is_empty());
    }

    #[test]
    fn a_pane_that_went_quiet_is_forgotten() {
        let mut b = OutputBatcher::default();
        let t = Instant::now();
        b.push("closed", b"a", 1, 1, t);
        b.push("p", b"b", 1, 1, t + 2 * BATCH_INTERVAL);
        assert_eq!(b.panes.len(), 1);
    }
}
