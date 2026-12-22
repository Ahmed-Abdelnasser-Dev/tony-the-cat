//! Cockpit shortcuts pressed while a browser webview has the keyboard.
//!
//! The UI sends the active keys; the native key handlers in `browser.rs` ask here whether a key
//! press is one of them. Only those keys are kept from the page, forwarded or logged.

use std::cell::Cell;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::State;

use crate::browser::BrowserShortcutPayload;

const MAX_KEYS: usize = 64;
const MAX_NAME_CHARS: usize = 64;
const MAX_LOG_BYTES: u64 = 256 * 1024;

/// A key with its modifiers, as `Chord` in `lib/shortcuts.ts`.
#[derive(Debug, Clone, Deserialize)]
pub struct NativeChord {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub meta: bool,
    /// Physical key, such as `KeyK`.
    pub code: String,
    /// Lower-case character or key name.
    pub key: String,
}

/// A native key event, described the way the DOM would.
#[derive(Debug, Clone, Default)]
pub struct KeyPress {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    pub meta: bool,
    pub alt_graph: bool,
    pub repeat: bool,
    pub code: String,
    pub key: String,
}

impl KeyPress {
    fn payload(&self, event_type: &str) -> BrowserShortcutPayload {
        BrowserShortcutPayload {
            event_type: event_type.to_string(),
            key: self.key.clone(),
            code: self.code.clone(),
            ctrl_key: self.ctrl,
            shift_key: self.shift,
            alt_key: self.alt,
            meta_key: self.meta,
            repeat: self.repeat,
        }
    }

    fn label(&self) -> String {
        let mut parts: Vec<&str> = Vec::new();
        for (on, name) in [(self.ctrl, "Ctrl"), (self.alt, "Alt"), (self.shift, "Shift"), (self.meta, "Meta")] {
            if on {
                parts.push(name);
            }
        }
        parts.push(if self.code.is_empty() { &self.key } else { &self.code });
        parts.join("+")
    }
}

/// Set while a forwarded shortcut's modifiers are still down in one webview.
#[derive(Default)]
pub struct HeldShortcut(Cell<bool>);

impl HeldShortcut {
    /// Call when the page receives the keyboard: a release may have gone elsewhere meanwhile.
    pub fn clear(&self) {
        self.0.set(false);
    }
}

/// Managed state: the keys the Cockpit wants, and the optional diagnostic log.
pub struct BrowserKeys {
    active: Mutex<Vec<NativeChord>>,
    log_path: Option<PathBuf>,
}

impl BrowserKeys {
    #[must_use]
    pub fn new(log_path: Option<PathBuf>) -> Self {
        Self { active: Mutex::default(), log_path }
    }

    fn set(&self, keys: Vec<NativeChord>) -> Result<(), String> {
        if keys.len() > MAX_KEYS {
            return Err(format!("at most {MAX_KEYS} shortcut keys are supported"));
        }
        if keys.iter().any(|k| [&k.code, &k.key].iter().any(|n| n.chars().count() > MAX_NAME_CHARS)) {
            return Err(format!("key names are limited to {MAX_NAME_CHARS} characters"));
        }
        *self.active.lock().unwrap_or_else(PoisonError::into_inner) = keys;
        Ok(())
    }

    /// The event to forward when `press` is a Cockpit shortcut; the page must not see it then.
    pub fn press(&self, held: &HeldShortcut, press: &KeyPress) -> Option<BrowserShortcutPayload> {
        if !matches(&self.active.lock().unwrap_or_else(PoisonError::into_inner), press) {
            return None;
        }
        held.0.set(true);
        self.log("seen keydown", &press.label());
        Some(press.payload("keydown"))
    }

    /// The event to forward when a modifier is released after a forwarded shortcut.
    pub fn release(&self, held: &HeldShortcut, press: &KeyPress) -> Option<BrowserShortcutPayload> {
        if !held.0.get() {
            return None;
        }
        let mut after = press.clone();
        match press.key.as_str() {
            "Control" => after.ctrl = false,
            "Alt" => after.alt = false,
            "Shift" => after.shift = false,
            "Meta" => after.meta = false,
            _ => return None,
        }
        held.0.set(after.ctrl || after.alt || after.meta);
        self.log("seen keyup", &press.key);
        Some(after.payload("keyup"))
    }

    /// Appends one step to the diagnostic log, when it is turned on. Never pass typed text.
    pub fn log(&self, step: &str, detail: &str) {
        let Some(path) = &self.log_path else { return };
        let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
        let line = format!("{ms} {step} {detail}");
        let _ = append_capped(path, line.trim_end());
    }
}

fn append_capped(path: &Path, line: &str) -> std::io::Result<()> {
    let size = std::fs::metadata(path).map_or(0, |m| m.len());
    if size + line.len() as u64 + 1 > MAX_LOG_BYTES {
        return Ok(());
    }
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "{line}")
}

/// Replaces the keys that browser webviews hand to the Cockpit. Empty means none.
#[tauri::command]
pub fn browser_set_shortcut_keys(
    state: State<'_, BrowserKeys>,
    keys: Vec<NativeChord>,
) -> Result<(), String> {
    state.set(keys)
}

/// The same rule as `matchesChord` in `lib/shortcuts.ts`: letters follow the character and fall
/// back to the key position on non-Latin layouts; other keys match by either.
fn matches(keys: &[NativeChord], press: &KeyPress) -> bool {
    let is_letter = |key: &str| key.len() == 1 && key.as_bytes()[0].is_ascii_alphabetic();
    let is_ascii_char = press.key.len() == 1 && press.key.as_bytes()[0].is_ascii_graphic();
    !press.alt_graph
        && keys.iter().any(|k| {
            if (k.ctrl, k.alt, k.shift, k.meta) != (press.ctrl, press.alt, press.shift, press.meta) {
                return false;
            }
            let same_position = !press.code.is_empty() && k.code == press.code;
            if is_letter(&k.key) {
                if is_ascii_char { press.key.eq_ignore_ascii_case(&k.key) } else { same_position }
            } else {
                press.key == k.key || (same_position && !is_letter(&press.key))
            }
        })
}

/// DOM `code` for a Linux evdev key code (GTK hardware key code minus 8).
#[must_use]
pub fn code_from_evdev(keycode: u16) -> Option<&'static str> {
    const FROM_1: [&str; 68] = [
        "Escape", "Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8",
        "Digit9", "Digit0", "Minus", "Equal", "Backspace", "Tab", "KeyQ", "KeyW", "KeyE", "KeyR",
        "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "BracketLeft", "BracketRight", "Enter",
        "ControlLeft", "KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL",
        "Semicolon", "Quote", "Backquote", "ShiftLeft", "Backslash", "KeyZ", "KeyX", "KeyC", "KeyV",
        "KeyB", "KeyN", "KeyM", "Comma", "Period", "Slash", "ShiftRight", "NumpadMultiply", "AltLeft",
        "Space", "CapsLock", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10",
    ];
    Some(match keycode {
        1..=68 => FROM_1[usize::from(keycode) - 1],
        71 => "Numpad7",
        72 => "Numpad8",
        73 => "Numpad9",
        74 => "NumpadSubtract",
        75 => "Numpad4",
        76 => "Numpad5",
        77 => "Numpad6",
        78 => "NumpadAdd",
        79 => "Numpad1",
        80 => "Numpad2",
        81 => "Numpad3",
        82 => "Numpad0",
        83 => "NumpadDecimal",
        86 => "IntlBackslash",
        87 => "F11",
        88 => "F12",
        96 => "NumpadEnter",
        97 => "ControlRight",
        98 => "NumpadDivide",
        100 => "AltRight",
        102 => "Home",
        103 => "ArrowUp",
        104 => "PageUp",
        105 => "ArrowLeft",
        106 => "ArrowRight",
        107 => "End",
        108 => "ArrowDown",
        109 => "PageDown",
        110 => "Insert",
        111 => "Delete",
        125 => "MetaLeft",
        126 => "MetaRight",
        _ => return None,
    })
}

/// DOM `code` for a Windows scan code. Plain ones equal the evdev codes.
#[cfg_attr(not(windows), allow(dead_code))]
#[must_use]
pub fn code_from_scan(scan: u32, extended: bool) -> Option<&'static str> {
    let evdev = match (extended, scan) {
        (false, 1..=88) => u16::try_from(scan).ok()?,
        (true, 0x1C) => 96,
        (true, 0x1D) => 97,
        (true, 0x35) => 98,
        (true, 0x38) => 100,
        (true, 0x47..=0x49) => u16::try_from(scan).ok()? - 0x47 + 102,
        (true, 0x4B) => 105,
        (true, 0x4D) => 106,
        (true, 0x4F..=0x53) => u16::try_from(scan).ok()? - 0x4F + 107,
        (true, 0x5B) => 125,
        (true, 0x5C) => 126,
        _ => return None,
    };
    code_from_evdev(evdev)
}

/// The character of a Windows virtual key, for letters and digits, which follow the layout.
#[cfg_attr(not(windows), allow(dead_code))]
#[must_use]
pub fn char_from_vk(vk: u32) -> Option<char> {
    match vk {
        0x30..=0x39 => char::from_u32(vk),
        0x41..=0x5A => char::from_u32(vk + 0x20),
        0x60..=0x69 => char::from_u32(vk - 0x30),
        _ => None,
    }
}

/// DOM `key` for a key: the character it types, or its name.
#[must_use]
pub fn key_name(code: &str, typed: Option<char>) -> String {
    const NAMED: [&str; 14] = [
        "Tab", "Enter", "Escape", "Backspace", "Insert", "Delete", "Home", "End", "PageUp",
        "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
    ];
    let is_function_key = code.strip_prefix('F').is_some_and(|n| n.parse::<u8>().is_ok());
    if is_function_key || NAMED.contains(&code) {
        return code.to_string();
    }
    for name in ["Control", "Shift", "Alt", "Meta"] {
        if code.strip_prefix(name).is_some_and(|side| side == "Left" || side == "Right") {
            return name.to_string();
        }
    }
    match typed {
        Some(c) if !c.is_control() => c.to_string(),
        _ => "Unidentified".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chord(mods: &str, code: &str, key: &str) -> NativeChord {
        NativeChord {
            ctrl: mods.contains("ctrl"),
            alt: mods.contains("alt"),
            shift: mods.contains("shift"),
            meta: mods.contains("meta"),
            code: code.into(),
            key: key.into(),
        }
    }

    fn press(mods: &str, code: &str, key: &str) -> KeyPress {
        let c = chord(mods, code, key);
        KeyPress { ctrl: c.ctrl, alt: c.alt, shift: c.shift, meta: c.meta, code: c.code, key: c.key, ..Default::default() }
    }

    #[test]
    fn matching_agrees_with_the_ui() {
        let k = [chord("ctrl", "KeyK", "k")];
        assert!(matches(&k, &press("ctrl", "KeyK", "k")));
        assert!(matches(&k, &press("ctrl", "KeyK", "K")), "Caps Lock");
        assert!(matches(&k, &press("ctrl", "KeyK", "ن")), "non-Latin layout");
        assert!(matches(&k, &press("ctrl", "KeyV", "k")), "Dvorak follows the letter");
        assert!(!matches(&k, &press("ctrl", "KeyK", "t")), "Dvorak follows the letter");
        assert!(!matches(&k, &press("ctrl shift", "KeyK", "K")));
        assert!(!matches(&k, &press("", "KeyK", "k")));
        assert!(!matches(&[], &press("ctrl", "KeyK", "k")));

        let bracket = [chord("ctrl alt", "BracketRight", "]")];
        assert!(matches(&bracket, &press("ctrl alt", "BracketRight", "Unidentified")));
        assert!(!matches(&bracket, &press("ctrl alt", "BracketRight", "x")));
        let digit = [chord("ctrl alt", "Digit2", "2")];
        assert!(matches(&digit, &press("ctrl alt", "Numpad2", "2")));

        let mut alt_gr = press("ctrl alt", "KeyF", "€");
        alt_gr.alt_graph = true;
        assert!(!matches(&[chord("ctrl alt", "KeyF", "f")], &alt_gr));
    }

    #[test]
    fn linux_and_windows_key_positions() {
        let expected = [
            (2, "Digit1"), (11, "Digit0"), (15, "Tab"), (16, "KeyQ"), (25, "KeyP"), (26, "BracketLeft"),
            (27, "BracketRight"), (29, "ControlLeft"), (30, "KeyA"), (38, "KeyL"), (42, "ShiftLeft"),
            (44, "KeyZ"), (50, "KeyM"), (54, "ShiftRight"), (56, "AltLeft"), (59, "F1"), (68, "F10"),
            (79, "Numpad1"), (87, "F11"), (88, "F12"),
        ];
        for (n, code) in expected {
            assert_eq!(code_from_evdev(n), Some(code));
            assert_eq!(code_from_scan(u32::from(n), false), Some(code));
        }
        let extended = [
            (97, 0x1D, "ControlRight"), (100, 0x38, "AltRight"), (102, 0x47, "Home"), (103, 0x48, "ArrowUp"),
            (105, 0x4B, "ArrowLeft"), (106, 0x4D, "ArrowRight"), (107, 0x4F, "End"), (108, 0x50, "ArrowDown"),
            (110, 0x52, "Insert"), (125, 0x5B, "MetaLeft"), (126, 0x5C, "MetaRight"),
        ];
        for (evdev, scan, code) in extended {
            assert_eq!(code_from_evdev(evdev), Some(code));
            assert_eq!(code_from_scan(scan, true), Some(code));
        }
        let all: Vec<_> = (0..=255).filter_map(code_from_evdev).collect();
        for c in 'A'..='Z' {
            assert!(all.contains(&format!("Key{c}").as_str()), "{c}");
        }
        for n in 0..=9 {
            assert!(all.contains(&format!("Digit{n}").as_str()), "{n}");
        }
        assert_eq!(code_from_evdev(250), None);
        assert_eq!(code_from_scan(0, false), None);
    }

    #[test]
    fn key_names() {
        assert_eq!(key_name("Tab", None), "Tab");
        assert_eq!(key_name("ControlLeft", None), "Control");
        assert_eq!(key_name("ArrowUp", None), "ArrowUp");
        assert_eq!(key_name("F8", None), "F8");
        assert_eq!(key_name("KeyK", Some('k')), "k");
        assert_eq!(key_name("Space", Some(' ')), " ");
        assert_eq!(key_name("BracketLeft", None), "Unidentified");
        assert_eq!(char_from_vk(0x4B), Some('k'));
        assert_eq!(char_from_vk(0x32), Some('2'));
        assert_eq!(char_from_vk(0x62), Some('2'));
        assert_eq!(char_from_vk(0xDB), None);
    }

    #[test]
    fn releases_are_forwarded_only_after_a_shortcut() {
        let keys = BrowserKeys::new(None);
        keys.set(vec![chord("ctrl shift", "Tab", "Tab")]).unwrap();
        let held = HeldShortcut::default();
        assert!(keys.release(&held, &press("ctrl", "ControlLeft", "Control")).is_none());
        assert!(keys.press(&held, &press("ctrl", "KeyT", "t")).is_none());

        let sent = keys.press(&held, &press("ctrl shift", "Tab", "Tab")).unwrap();
        assert_eq!((sent.event_type.as_str(), sent.code.as_str(), sent.ctrl_key), ("keydown", "Tab", true));
        // Native events still count the key being released as held; the DOM does not.
        assert!(keys.release(&held, &press("ctrl shift", "Tab", "Tab")).is_none());
        let shift = keys.release(&held, &press("ctrl shift", "ShiftLeft", "Shift")).unwrap();
        assert!(shift.ctrl_key && !shift.shift_key);
        let ctrl = keys.release(&held, &press("ctrl", "ControlLeft", "Control")).unwrap();
        assert_eq!((ctrl.event_type.as_str(), ctrl.ctrl_key), ("keyup", false));
        assert!(keys.release(&held, &press("ctrl", "ControlLeft", "Control")).is_none());
    }

    #[test]
    fn a_missed_release_does_not_outlive_the_focus() {
        let keys = BrowserKeys::new(None);
        keys.set(vec![chord("ctrl", "KeyK", "k")]).unwrap();
        let held = HeldShortcut::default();
        // The main UI took the keyboard, so the page never saw Ctrl go up.
        keys.press(&held, &press("ctrl", "KeyK", "k")).unwrap();
        held.clear();
        assert!(keys.release(&held, &press("shift", "ShiftLeft", "Shift")).is_none());
    }

    #[test]
    fn refuses_unreasonable_key_lists() {
        let keys = BrowserKeys::new(None);
        assert!(keys.set(vec![chord("ctrl", "KeyK", "k"); 64]).is_ok());
        assert!(keys.set(vec![chord("ctrl", "KeyK", "k"); 65]).is_err());
        assert!(keys.set(vec![chord("ctrl", &"x".repeat(65), "k")]).is_err());
        // A refused list leaves the previous one in place.
        assert!(keys.press(&HeldShortcut::default(), &press("ctrl", "KeyK", "k")).is_some());
    }

    #[test]
    fn log_holds_matched_shortcuts_only_and_stops_growing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("key-log.txt");
        let keys = BrowserKeys::new(Some(path.clone()));
        keys.set(vec![chord("ctrl", "Tab", "Tab")]).unwrap();
        let held = HeldShortcut::default();
        keys.press(&held, &press("", "KeyP", "p"));
        assert!(!path.exists());

        keys.press(&held, &press("ctrl", "Tab", "Tab"));
        keys.log("sent", "");
        let text = std::fs::read_to_string(&path).unwrap();
        let lines: Vec<_> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        assert!(lines[0].ends_with(" seen keydown Ctrl+Tab"), "{text}");
        assert!(lines[1].ends_with(" sent"), "{text}");

        std::fs::write(&path, vec![b'x'; 256 * 1024]).unwrap();
        keys.log("sent", "");
        assert_eq!(std::fs::metadata(&path).unwrap().len(), 256 * 1024);
    }
}
