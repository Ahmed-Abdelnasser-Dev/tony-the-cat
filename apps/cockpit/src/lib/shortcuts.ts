import type { KeyEventLike } from "./terminalShortcuts";

export type PaneDirection = "left" | "right" | "up" | "down";

export type GlobalShortcutAction =
  | { type: "toggle-palette" }
  | { type: "toggle-sidebar" }
  | { type: "workspace-switcher"; delta: 1 | -1 }
  | { type: "workspace-jump"; index: number }
  | { type: "pane-focus-dir"; direction: PaneDirection }
  | { type: "pane-cycle"; delta: 1 | -1 }
  | { type: "open-usage" }
  | { type: "toggle-focus" };

function parseDigitIndex(e: KeyEventLike): number | null {
  if (e.code && /^(?:Digit|Numpad)[1-9]$/.test(e.code)) {
    return Number(e.code.charAt(e.code.length - 1)) - 1;
  }
  if (/^[1-9]$/.test(e.key)) {
    return Number(e.key) - 1;
  }
  return null;
}

export interface BrowserShortcutPayload {
  event_type: "keydown" | "keyup";
  key: string;
  code?: string;
  ctrl_key: boolean;
  shift_key: boolean;
  alt_key: boolean;
  meta_key: boolean;
  repeat?: boolean;
}

/**
 * Returns true if a keyup event represents releasing the Control modifier,
 * even when Linux/Wayland reports `Unidentified` in `e.key`.
 */
export function isControlReleaseEvent(e: KeyEventLike): boolean {
  return (
    e.key === "Control" ||
    e.code === "ControlLeft" ||
    e.code === "ControlRight" ||
    !e.ctrlKey
  );
}

export type ShortcutId =
  | "palette"
  | "sidebar"
  | "workspace-next"
  | "workspace-prev"
  | "workspace-jump"
  | "pane-direction"
  | "pane-next"
  | "pane-prev"
  | "usage"
  | "focus-layout";

/** `everywhere` also works in a terminal or agent; `outsideTerminal` goes to the program there. */
export type ShortcutSlot = "everywhere" | "outsideTerminal";

/**
 * One key with its modifiers. `code` is the physical key, `key` the lower-case character or key
 * name. Groups use code "Digits" (1-9) or "Arrows"; only their modifiers can change.
 */
export interface Chord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  code: string;
  key: string;
}

export interface Binding {
  everywhere: Chord | null;
  outsideTerminal: Chord | null;
}

export interface ShortcutConfig {
  enabled: boolean;
  bindings: Record<ShortcutId, Binding>;
}

const DIGITS = "Digits";
const ARROWS = "Arrows";
const ARROW_DIRECTIONS: Record<string, PaneDirection> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

function chord(mods: string, code: string, key: string): Chord {
  return {
    ctrl: mods.includes("ctrl"),
    alt: mods.includes("alt"),
    shift: mods.includes("shift"),
    meta: false,
    code,
    key,
  };
}

const only = (everywhere: Chord): Binding => ({ everywhere, outsideTerminal: null });

export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  enabled: true,
  bindings: {
    palette: {
      everywhere: chord("ctrl shift", "KeyP", "p"),
      outsideTerminal: chord("ctrl", "KeyK", "k"),
    },
    sidebar: {
      everywhere: chord("ctrl shift", "KeyB", "b"),
      outsideTerminal: chord("ctrl", "KeyB", "b"),
    },
    "workspace-next": only(chord("ctrl", "Tab", "Tab")),
    "workspace-prev": only(chord("ctrl shift", "Tab", "Tab")),
    "workspace-jump": only(chord("ctrl alt", DIGITS, DIGITS)),
    "pane-direction": only(chord("ctrl alt", ARROWS, ARROWS)),
    "pane-next": only(chord("ctrl alt", "BracketRight", "]")),
    "pane-prev": only(chord("ctrl alt", "BracketLeft", "[")),
    usage: only(chord("ctrl alt", "KeyR", "r")),
    "focus-layout": only(chord("ctrl alt", "KeyF", "f")),
  },
};

export const SHORTCUT_IDS = Object.keys(DEFAULT_SHORTCUTS.bindings) as ShortcutId[];

/** True for the shortcuts that cover several keys, where only the modifiers can change. */
export function isGroupChord(c: Chord): boolean {
  return c.code === DIGITS || c.code === ARROWS;
}

const isAsciiLetter = (key: string) => /^[a-z]$/i.test(key);

function sameModifiers(e: KeyEventLike, c: Chord): boolean {
  return (
    e.ctrlKey === c.ctrl && e.altKey === c.alt && e.shiftKey === c.shift && e.metaKey === c.meta
  );
}

/** Windows reports AltGr as Ctrl+Alt, but the user is typing a character such as `@`. */
function isAltGraph(e: KeyEventLike): boolean {
  return Boolean(e.getModifierState?.("AltGraph"));
}

/**
 * Letters follow the character, so they work on every Latin layout, and fall back to the
 * physical key on non-Latin ones. Other keys match by either, because Shift and remapped
 * Ctrl+Alt layers change the character they report.
 */
export function matchesChord(e: KeyEventLike, c: Chord): boolean {
  if (!sameModifiers(e, c) || isAltGraph(e)) return false;
  if (c.code === DIGITS) return parseDigitIndex(e) !== null;
  if (c.code === ARROWS) return arrowDirection(e) !== null;
  if (isAsciiLetter(c.key)) {
    return /^[\x21-\x7e]$/.test(e.key) ? e.key.toLowerCase() === c.key : e.code === c.code;
  }
  return e.key === c.key || (Boolean(e.code) && e.code === c.code && !isAsciiLetter(e.key));
}

function arrowDirection(e: KeyEventLike): PaneDirection | null {
  return ARROW_DIRECTIONS[e.key] ?? ARROW_DIRECTIONS[e.code ?? ""] ?? null;
}

function toAction(id: ShortcutId, e: KeyEventLike): GlobalShortcutAction | null {
  switch (id) {
    case "palette":
      return { type: "toggle-palette" };
    case "sidebar":
      return { type: "toggle-sidebar" };
    case "workspace-next":
      return { type: "workspace-switcher", delta: 1 };
    case "workspace-prev":
      return { type: "workspace-switcher", delta: -1 };
    case "workspace-jump": {
      const index = parseDigitIndex(e);
      return index === null ? null : { type: "workspace-jump", index };
    }
    case "pane-direction": {
      const direction = arrowDirection(e);
      return direction && { type: "pane-focus-dir", direction };
    }
    case "pane-next":
      return { type: "pane-cycle", delta: 1 };
    case "pane-prev":
      return { type: "pane-cycle", delta: -1 };
    case "usage":
      return { type: "open-usage" };
    case "focus-layout":
      return { type: "toggle-focus" };
  }
}

/** The Cockpit action for a key press, or null when it belongs to whatever is focused. */
export function classifyShortcut(
  e: KeyEventLike,
  config: ShortcutConfig,
  terminalFocused: boolean
): GlobalShortcutAction | null {
  if (!config.enabled) return null;
  for (const id of SHORTCUT_IDS) {
    const { everywhere, outsideTerminal } = config.bindings[id];
    if (
      (everywhere && matchesChord(e, everywhere)) ||
      (!terminalFocused && outsideTerminal && matchesChord(e, outsideTerminal))
    ) {
      return toAction(id, e);
    }
  }
  return null;
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "CapsLock"]);

/** The chord being pressed, or null while only modifiers are down. */
export function chordFromEvent(e: KeyEventLike): Chord | null {
  const code = e.code ?? "";
  if (MODIFIER_KEYS.has(e.key) || /^(Control|Shift|Alt|Meta|OS)(Left|Right)$/.test(code)) return null;
  if (isAltGraph(e)) return null;
  let key = isAsciiLetter(e.key) ? e.key.toLowerCase() : e.key;
  // Non-Latin layouts: store the Latin letter printed on that key.
  if (/^Key[A-Z]$/.test(code) && !/^[\x21-\x7e]$/.test(e.key)) key = code.charAt(3).toLowerCase();
  if (!code && (key === "Dead" || key === "Unidentified")) return null;
  return { ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, code, key };
}

/** Whether a chord may be used as a Cockpit shortcut. */
export function checkChord(c: Chord): "ok" | "needs-modifier" | "terminal-key" {
  const key = c.key.toLowerCase();
  if (!c.alt) {
    const ctrlOnly = c.ctrl && !c.shift && !c.meta;
    const ctrlShift = c.ctrl && c.shift && !c.meta;
    const shiftOnly = c.shift && !c.ctrl && !c.meta;
    const metaOnly = c.meta && !c.ctrl && !c.shift;
    if (
      (ctrlOnly && ["c", "v", "insert"].includes(key)) ||
      ((ctrlShift || metaOnly) && ["c", "v", "a"].includes(key)) ||
      (shiftOnly && key === "insert")
    ) {
      return "terminal-key";
    }
  }
  if (c.ctrl || c.alt || c.meta || /^F\d{1,2}$/.test(c.key)) return "ok";
  return "needs-modifier";
}

function expandChord(c: Chord): Chord[] {
  if (c.code === DIGITS) {
    return Array.from({ length: 9 }, (_, i) => ({ ...c, code: `Digit${i + 1}`, key: `${i + 1}` }));
  }
  if (c.code === ARROWS) {
    return Object.keys(ARROW_DIRECTIONS).map((name) => ({ ...c, code: name, key: name }));
  }
  return [c];
}

function sameChord(a: Chord, b: Chord): boolean {
  if (a.ctrl !== b.ctrl || a.alt !== b.alt || a.shift !== b.shift || a.meta !== b.meta) return false;
  if (isAsciiLetter(a.key) || isAsciiLetter(b.key)) return a.key === b.key;
  return a.key === b.key || (a.code !== "" && a.code === b.code);
}

/** Every key the Cockpit currently claims, with groups spelled out. */
export function activeChords(config: ShortcutConfig): Chord[] {
  if (!config.enabled) return [];
  return SHORTCUT_IDS.flatMap((id) => {
    const { everywhere, outsideTerminal } = config.bindings[id];
    return [everywhere, outsideTerminal].flatMap((c) => (c ? expandChord(c) : []));
  });
}

/** The action that already uses `wanted`, ignoring the binding being edited. */
export function findConflict(
  config: ShortcutConfig,
  wanted: Chord,
  self: { id: ShortcutId; slot: ShortcutSlot }
): { id: ShortcutId; slot: ShortcutSlot } | null {
  const keys = expandChord(wanted);
  for (const id of SHORTCUT_IDS) {
    for (const slot of ["everywhere", "outsideTerminal"] as const) {
      if (id === self.id && slot === self.slot) continue;
      const used = config.bindings[id][slot];
      if (used && expandChord(used).some((u) => keys.some((k) => sameChord(u, k)))) {
        return { id, slot };
      }
    }
  }
  return null;
}

const KEY_LABELS: Record<string, string> = {
  [DIGITS]: "1-9",
  [ARROWS]: "Arrows",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Escape: "Esc",
  " ": "Space",
};

export function formatChord(c: Chord): string {
  const key = KEY_LABELS[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key);
  return [c.ctrl && "Ctrl", c.alt && "Alt", c.shift && "Shift", c.meta && "Meta", key]
    .filter(Boolean)
    .join("+");
}

/** The key to show in tooltips and menus, or null when the action has none. */
export function shortcutLabel(config: ShortcutConfig, id: ShortcutId): string | null {
  if (!config.enabled) return null;
  const { everywhere, outsideTerminal } = config.bindings[id];
  const shown = outsideTerminal ?? everywhere;
  return shown && formatChord(shown);
}

/**
 * Classifies a keyboard event into a Cockpit-level global shortcut action.
 *
 * Uses terminal-safe modifier chords so bash/zsh readline keys (like Alt+Left/Right
 * or Ctrl+C) continue to reach the PTY untouched. Matches physical `e.code` in
 * addition to `e.key` so non-Latin layouts and Linux `Ctrl+Alt` remappings work reliably.
 */
export function classifyGlobalShortcut(e: KeyEventLike): GlobalShortcutAction | null {
  const keyLower = e.key.toLowerCase();
  const code = e.code ?? "";

  // Ctrl+Tab / Ctrl+Shift+Tab: deferred MRU workspace switcher
  if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "Tab" || code === "Tab")) {
    return { type: "workspace-switcher", delta: e.shiftKey ? -1 : 1 };
  }

  // Ctrl/Cmd+K: Command Palette
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (code === "KeyK" || keyLower === "k")
  ) {
    return { type: "toggle-palette" };
  }

  // Ctrl/Cmd+B: Toggle Sidebar
  if (
    (e.ctrlKey || e.metaKey) &&
    !e.altKey &&
    !e.shiftKey &&
    (code === "KeyB" || keyLower === "b")
  ) {
    return { type: "toggle-sidebar" };
  }

  // Ctrl+Alt+* navigation & Cockpit commands
  if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
    if (e.key === "ArrowLeft" || code === "ArrowLeft") {
      return { type: "pane-focus-dir", direction: "left" };
    }
    if (e.key === "ArrowRight" || code === "ArrowRight") {
      return { type: "pane-focus-dir", direction: "right" };
    }
    if (e.key === "ArrowUp" || code === "ArrowUp") {
      return { type: "pane-focus-dir", direction: "up" };
    }
    if (e.key === "ArrowDown" || code === "ArrowDown") {
      return { type: "pane-focus-dir", direction: "down" };
    }

    if (e.key === "[" || code === "BracketLeft") {
      return { type: "pane-cycle", delta: -1 };
    }
    if (e.key === "]" || code === "BracketRight") {
      return { type: "pane-cycle", delta: 1 };
    }

    if (code === "KeyR" || keyLower === "r") return { type: "open-usage" };
    if (code === "KeyF" || keyLower === "f") return { type: "toggle-focus" };

    const digitIdx = parseDigitIndex(e);
    if (digitIdx !== null) {
      return { type: "workspace-jump", index: digitIdx };
    }
  }

  return null;
}

/**
 * Returns true if the event matches a global Cockpit shortcut that xterm.js
 * should never forward to the PTY.
 */
export function isGlobalShortcutChord(e: KeyEventLike): boolean {
  return classifyGlobalShortcut(e) !== null;
}
