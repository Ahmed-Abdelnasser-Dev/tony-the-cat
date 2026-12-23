//! Reads what an agent says about itself. Claude Code and Codex ask the terminal
//! `ESC ] 7501 ; ? BEL`, and after an answer they report `state=working` and so on.
//!
//! Any program can print this, so it is only ever shown as text.

use std::collections::HashMap;

/// Sent back when a program asks whether its status is understood.
pub const ANSWER: &[u8] = b"\x1b]7501;?;v=1\x07";
/// An unfinished signal longer than this is dropped.
pub const MAX_SIGNAL_BYTES: usize = 4096;
/// A question is cut to this length.
pub const MAX_MESSAGE_CHARS: usize = 200;
/// A signal id is cut to this length.
pub const MAX_ID_CHARS: usize = 128;
/// Things one program can report side by side.
const MAX_IDS: usize = 16;
const START: &[u8] = b"\x1b]7501;";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case", tag = "state")]
pub enum AgentStatus {
    Working,
    Blocked { message: Option<String> },
    Done,
    Idle,
}

impl AgentStatus {
    fn urgency(&self) -> u8 {
        match self {
            Self::Blocked { .. } => 3,
            Self::Working => 2,
            Self::Done => 1,
            Self::Idle => 0,
        }
    }
}

/// What one piece of output said.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Seen {
    /// The program asked; send it [`ANSWER`].
    pub answer: bool,
    /// [`StatusBook::status`] is different now.
    pub changed: bool,
}

#[derive(Default)]
struct PaneSignals {
    session: u64,
    /// The start of a signal whose end has not arrived.
    unfinished: Vec<u8>,
    /// Newest last. The id is empty when the program gave none.
    open: Vec<(String, AgentStatus)>,
}

impl PaneSignals {
    fn status(&self) -> Option<&AgentStatus> {
        self.open.iter().map(|(_, s)| s).max_by_key(|s| s.urgency())
    }
}

/// The latest status of every Pane.
#[derive(Default)]
pub struct StatusBook {
    panes: HashMap<String, PaneSignals>,
}

impl StatusBook {
    /// Reads live output. Saved history must never come here: its signals are old.
    pub fn read(&mut self, pane_id: &str, session: u64, data: &[u8]) -> Seen {
        let quiet = match self.panes.get(pane_id) {
            Some(p) => p.session == session && p.unfinished.is_empty(),
            None => true,
        };
        if quiet && !data.contains(&0x1b) {
            return Seen::default();
        }
        let pane = self.panes.entry(pane_id.to_string()).or_default();
        let before = pane.status().cloned();
        if pane.session != session {
            *pane = PaneSignals { session, ..PaneSignals::default() };
        }
        let mut joined = std::mem::take(&mut pane.unfinished);
        let data = if joined.is_empty() {
            data
        } else {
            joined.extend_from_slice(data);
            &joined
        };
        let mut answer = false;
        let mut rest = data;
        while let Some(at) = rest.iter().position(|b| *b == 0x1b) {
            rest = &rest[at..];
            if !rest.starts_with(START) {
                if START.starts_with(rest) {
                    pane.unfinished = rest.to_vec();
                    break;
                }
                rest = &rest[1..];
                continue;
            }
            let body = &rest[START.len()..];
            let end = body.iter().position(|b| matches!(b, 0x07 | 0x1b));
            match end {
                Some(end) if body[end] == 0x07 || body.get(end + 1) == Some(&b'\\') => {
                    answer |= &body[..end] == b"?";
                    apply(&mut pane.open, &body[..end]);
                    rest = &body[end + 1..];
                }
                // Another sequence began, so this one is broken.
                Some(end) if end + 1 < body.len() => rest = &body[end..],
                _ => {
                    if rest.len() <= MAX_SIGNAL_BYTES {
                        pane.unfinished = rest.to_vec();
                    }
                    break;
                }
            }
        }
        let changed = pane.status() != before.as_ref();
        if pane.open.is_empty() && pane.unfinished.is_empty() {
            self.panes.remove(pane_id);
        }
        Seen { answer, changed }
    }

    /// Something was typed in a plain shell, so its question was seen. A shell that is `idle`,
    /// running no program, does not work either. True when anything was dropped.
    pub fn clear_typed(&mut self, pane_id: &str, idle: bool) -> bool {
        let Some(pane) = self.panes.get_mut(pane_id) else { return false };
        let before = pane.open.len();
        pane.open.retain(|(_, s)| match s {
            AgentStatus::Blocked { .. } => false,
            AgentStatus::Working => !idle,
            AgentStatus::Done | AgentStatus::Idle => true,
        });
        pane.open.len() != before
    }

    #[must_use]
    pub fn status(&self, pane_id: &str) -> Option<AgentStatus> {
        self.panes.get(pane_id)?.status().cloned()
    }

    /// Forgets a Pane whose session ended. True when it had a status.
    pub fn forget(&mut self, pane_id: &str) -> bool {
        self.panes.remove(pane_id).is_some_and(|p| p.status().is_some())
    }

    #[must_use]
    pub fn all(&self) -> HashMap<String, AgentStatus> {
        self.panes
            .iter()
            .filter_map(|(id, p)| Some((id.clone(), p.status()?.clone())))
            .collect()
    }
}

/// Applies `state=…:id=…:msg=…` to the open statuses. Unknown states change nothing.
fn apply(open: &mut Vec<(String, AgentStatus)>, body: &[u8]) {
    let Ok(body) = std::str::from_utf8(body) else { return };
    let field = |name: &str| {
        body.split(':')
            .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
    };
    let id: String = field("id").unwrap_or_default().chars().take(MAX_ID_CHARS).collect();
    let status = match field("state") {
        Some("working") => AgentStatus::Working,
        Some("blocked") => AgentStatus::Blocked { message: field("msg").and_then(readable) },
        Some("done") => AgentStatus::Done,
        Some("idle") => AgentStatus::Idle,
        Some("clear") => {
            open.retain(|(open_id, _)| !id.is_empty() && open_id != &id);
            return;
        }
        _ => return,
    };
    open.retain(|(open_id, _)| open_id != &id);
    if open.len() == MAX_IDS {
        open.remove(0);
    }
    open.push((id, status));
}

/// The question as one short line of plain text.
fn readable(msg: &str) -> Option<String> {
    use base64::Engine as _;
    let bytes = base64::engine::general_purpose::STANDARD.decode(msg).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    // Direction marks could make a harmful command look harmless.
    let hidden = |c: char| {
        (c.is_control() && !c.is_whitespace())
            || matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
    };
    let shown: String = text.chars().filter(|c| !hidden(*c)).collect();
    let line = shown.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut: String = line.chars().take(MAX_MESSAGE_CHARS).collect();
    (!cut.is_empty()).then_some(cut)
}

#[cfg(test)]
mod tests {
    use super::*;
    use AgentStatus::*;

    fn asks(message: &str) -> Option<AgentStatus> {
        Some(Blocked { message: Some(message.to_string()) })
    }

    /// Reads one piece for Pane "p" and returns its status.
    fn after(book: &mut StatusBook, data: &[u8]) -> Option<AgentStatus> {
        book.read("p", 1, data);
        book.status("p")
    }

    #[test]
    fn asks_and_answers() {
        let mut b = StatusBook::default();
        for ask in [&b"\x1b]7501;?\x07"[..], b"text\x1b]7501;?\x1b\\more"] {
            assert_eq!(b.read("p", 1, ask), Seen { answer: true, changed: false });
        }
        assert!(!b.read("p", 1, ANSWER).answer, "its own answer, echoed, is not a question");
        assert_eq!(b.status("p"), None);
    }

    #[test]
    fn reads_each_state() {
        let mut b = StatusBook::default();
        assert_eq!(after(&mut b, b"\x1b]7501;state=idle:app=claude-code\x07"), Some(Idle));
        assert_eq!(after(&mut b, b"\x1b]7501;state=working:app=claude-code\x07"), Some(Working));
        assert_eq!(
            after(&mut b, b"\x1b]7501;state=blocked:app=codex:kind=permission\x07"),
            Some(Blocked { message: None })
        );
        assert_eq!(after(&mut b, b"\x1b]7501;state=done:app=claude-code\x07"), Some(Done));
    }

    #[test]
    fn says_changed_only_when_it_did() {
        let mut b = StatusBook::default();
        let working = b"\x1b]7501;state=working\x07";
        assert!(b.read("p", 1, working).changed);
        assert!(!b.read("p", 1, working).changed);
    }

    #[test]
    fn blocked_message_is_decoded() {
        let mut b = StatusBook::default();
        assert_eq!(
            after(&mut b, b"\x1b]7501;state=blocked:kind=permission:msg=YXBwcm92ZSBCYXNoOiB0b3VjaCBh\x07"),
            asks("approve Bash: touch a")
        );
    }

    #[test]
    fn signal_split_at_every_byte() {
        let whole = b"a\x1b]7501;state=blocked:msg=aGk=\x1b\\b";
        for at in 0..=whole.len() {
            let mut b = StatusBook::default();
            b.read("p", 1, &whole[..at]);
            assert_eq!(after(&mut b, &whole[at..]), asks("hi"), "split at {at}");
        }
        let mut b = StatusBook::default();
        for byte in whole {
            b.read("p", 1, &[*byte]);
        }
        assert_eq!(b.status("p"), asks("hi"));
    }

    #[test]
    fn several_signals_in_one_piece() {
        let mut b = StatusBook::default();
        let seen = b.read("p", 1, b"\x1b]7501;?\x07\x1b]7501;state=idle\x07x\x1b]7501;state=working\x07");
        assert_eq!(seen, Seen { answer: true, changed: true });
        assert_eq!(b.status("p"), Some(Working));
    }

    #[test]
    fn most_urgent_id_wins_and_clear_removes_one() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working:app=codex\x07");
        assert_eq!(after(&mut b, b"\x1b]7501;state=blocked:id=a\x07"), Some(Blocked { message: None }));
        assert_eq!(after(&mut b, b"\x1b]7501;state=clear:id=a\x07"), Some(Working));
    }

    #[test]
    fn clear_without_id_removes_all() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working\x07\x1b]7501;state=blocked:id=a\x07");
        assert_eq!(after(&mut b, b"\x1b]7501;state=clear\x07"), None);
    }

    #[test]
    fn at_most_16_ids() {
        let mut b = StatusBook::default();
        for i in 0..100 {
            b.read("p", 1, format!("\x1b]7501;state=done:id={i}\x07").as_bytes());
        }
        assert_eq!(b.panes["p"].open.len(), MAX_IDS);
    }

    #[test]
    fn new_session_starts_empty() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working\x07\x1b]7501;state=bl");
        assert!(b.read("p", 2, b"ocked\x07").changed);
        assert_eq!(b.status("p"), None);
    }

    #[test]
    fn unfinished_signal_is_dropped_after_4_kb() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=blocked:msg=");
        for _ in 0..100 {
            b.read("p", 1, &[b'A'; 1000]);
            assert!(b.panes.get("p").is_none_or(|p| p.unfinished.len() <= MAX_SIGNAL_BYTES));
        }
        assert_eq!(b.status("p"), None);
        assert_eq!(after(&mut b, b"\x1b]7501;state=done\x07"), Some(Done));
    }

    #[test]
    fn bad_base64_and_unknown_states_are_ignored() {
        let mut b = StatusBook::default();
        assert_eq!(after(&mut b, b"\x1b]7501;state=blocked:msg=%%%\x07"), Some(Blocked { message: None }));
        for junk in [&b"\x1b]7501;state=dancing\x07"[..], b"\x1b]7501;\x07", b"\x1b]7501;\xff\xfe\x07", b"\x1b]7501;id=x\x07"] {
            assert!(!b.read("p", 1, junk).changed);
        }
    }

    #[test]
    fn control_characters_are_removed_and_text_is_cut_at_200() {
        use base64::Engine as _;
        let mut b = StatusBook::default();
        let send = |text: &str| {
            let msg = base64::engine::general_purpose::STANDARD.encode(text);
            format!("\x1b]7501;state=blocked:msg={msg}\x07").into_bytes()
        };
        assert_eq!(after(&mut b, &send("run\n\x1b[31m this\u{202e}?")), asks("run [31m this?"));
        let Some(Blocked { message: Some(long) }) = after(&mut b, &send(&"é".repeat(900))) else {
            panic!("no question");
        };
        assert_eq!(long.chars().count(), MAX_MESSAGE_CHARS);
        assert_eq!(after(&mut b, &send("  \n ")), Some(Blocked { message: None }));
    }

    #[test]
    fn plain_output_changes_nothing() {
        let mut b = StatusBook::default();
        for text in [&b"hello"[..], b"\x1b[31mred\x1b[0m", b"\x1b]0;title\x07", b"\x1b]750", b"2;no\x07"] {
            assert_eq!(b.read("p", 1, text), Seen::default());
        }
        assert_eq!(b.status("p"), None);
        assert!(b.panes.is_empty(), "a Pane that says nothing costs nothing");
    }

    #[test]
    fn status_is_gone_after_sleep_and_back_after_wake() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=blocked:msg=aGk=\x07");
        assert!(b.forget("p"), "sleep");
        assert_eq!(b.status("p"), None);
        b.read("p", 2, b"resumed\x1b]7501;state=blocked:msg=aGk=\x07");
        assert_eq!(b.status("p"), asks("hi"));
    }

    #[test]
    fn typing_in_a_shell_clears_a_question() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working\x07\x1b]7501;state=blocked:id=a\x07");
        assert!(b.clear_typed("p", false));
        assert_eq!(b.status("p"), Some(Working), "the program still runs");
        assert!(!b.clear_typed("p", false));
    }

    #[test]
    fn typing_in_a_shell_that_runs_nothing_clears_working_too() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working\x07\x1b]7501;state=done:id=a\x07");
        assert!(b.clear_typed("p", true));
        assert_eq!(b.status("p"), Some(Done));
        assert!(!b.clear_typed("p", true));
    }

    #[test]
    fn forget_removes_everything_of_a_pane() {
        let mut b = StatusBook::default();
        b.read("p", 1, b"\x1b]7501;state=working\x07");
        assert_eq!(b.all(), HashMap::from([("p".to_string(), Working)]));
        assert!(b.forget("p"));
        assert!(!b.forget("p"));
        assert!(b.all().is_empty());
    }

    #[test]
    fn long_signal_ids_are_capped_and_still_clear() {
        let mut b = StatusBook::default();
        let long_id = "x".repeat(500);
        let working = format!("\x1b]7501;state=working:id={long_id}\x07");
        let clear = format!("\x1b]7501;state=clear:id={long_id}\x07");
        b.read("p", 1, working.as_bytes());
        assert_eq!(b.panes["p"].open[0].0.chars().count(), MAX_ID_CHARS);
        assert_eq!(b.status("p"), Some(Working));
        b.read("p", 1, clear.as_bytes());
        assert_eq!(b.status("p"), None);
    }
}
