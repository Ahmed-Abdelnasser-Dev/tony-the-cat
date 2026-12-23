import type { KeyEventLike } from "./terminalShortcuts";
import type { TextStep } from "./textSize";

export type PaneDirection = "left" | "right" | "up" | "down";

export type GlobalShortcutAction =
  | { type: "toggle-palette" }
  | { type: "toggle-sidebar" }
  | { type: "workspace-switcher"; delta: 1 | -1 }
  | { type: "workspace-jump"; index: number }
  | { type: "pane-focus-dir"; direction: PaneDirection }
  | { type: "pane-cycle"; delta: 1 | -1 }
  | { type: "open-usage" }
  | { type: "toggle-focus" }
  | { type: "text-size"; step: TextStep };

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

export type HeldModifier = "ctrl" | "alt" | "meta";

const HELD_MODIFIERS: Record<HeldModifier, { flag: "ctrlKey" | "altKey" | "metaKey"; key: string; label: string }> = {
  ctrl: { flag: "ctrlKey", key: "Control", label: "Ctrl" },
  alt: { flag: "altKey", key: "Alt", label: "Alt" },
  meta: { flag: "metaKey", key: "Meta", label: "Meta" },
};

/** The modifiers whose release finishes a held shortcut. Shift only reverses the direction. */
export function heldModifiers(e: KeyEventLike): HeldModifier[] {
  return (Object.keys(HELD_MODIFIERS) as HeldModifier[]).filter((m) => e[HELD_MODIFIERS[m].flag]);
}

/**
 * True when a keyup releases one of `held`, even when Linux/Wayland reports `Unidentified`
 * in `e.key`, or when one of them turns out to be up already.
 */
export function isHoldReleased(e: KeyEventLike, held: HeldModifier[]): boolean {
  return held.some((m) => {
    const { flag, key } = HELD_MODIFIERS[m];
    return e.key === key || e.code === `${key}Left` || e.code === `${key}Right` || !e[flag];
  });
}

export function formatHeld(held: HeldModifier[]): string {
  return held.map((m) => HELD_MODIFIERS[m].label).join("+");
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
  | "focus-layout"
  | "text-larger"
  | "text-smaller"
  | "text-normal";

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
    // Last, so that a key the user gave to something else wins.
    "text-larger": only(chord("ctrl", "Equal", "+")),
    "text-smaller": only(chord("ctrl", "Minus", "-")),
    "text-normal": only(chord("ctrl", "Digit0", "0")),
  },
};

export const SHORTCUT_IDS = Object.keys(DEFAULT_SHORTCUTS.bindings) as ShortcutId[];

/** True for the shortcuts that cover several keys, where only the modifiers can change. */
export function isGroupChord(c: Chord): boolean {
  return c.code === DIGITS || c.code === ARROWS;
}

const isAsciiLetter = (key: string) => /^[a-z]$/i.test(key);

function sameModifiers(e: KeyEventLike, c: Chord): boolean {
  // `+` is typed with Shift on most keyboards and without it on the number pad.
  const shift = e.shiftKey === c.shift || (c.key === "+" && e.key === "+");
  return e.ctrlKey === c.ctrl && e.altKey === c.alt && shift && e.metaKey === c.meta;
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
    case "text-larger":
      return { type: "text-size", step: 1 };
    case "text-smaller":
      return { type: "text-size", step: -1 };
    case "text-normal":
      return { type: "text-size", step: 0 };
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
  const shift = a.shift === b.shift || (a.key === "+" && b.key === "+");
  if (a.ctrl !== b.ctrl || a.alt !== b.alt || !shift || a.meta !== b.meta) return false;
  if (isAsciiLetter(a.key) || isAsciiLetter(b.key)) return a.key === b.key;
  return a.key === b.key || (a.code !== "" && a.code === b.code);
}

/** Web pages zoom themselves with the same keys, so these are not claimed from them. */
const LEFT_TO_WEB_PAGES = new Set<ShortcutId>(["text-larger", "text-smaller", "text-normal"]);

/** Every key the Cockpit claims from web pages, with groups spelled out. */
export function activeChords(config: ShortcutConfig): Chord[] {
  if (!config.enabled) return [];
  return SHORTCUT_IDS.filter((id) => !LEFT_TO_WEB_PAGES.has(id)).flatMap((id) => {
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

/** Adds the current key to a tooltip: `Toggle sidebar (Ctrl+B)`. */
export function withShortcut(text: string, config: ShortcutConfig, id: ShortcutId): string {
  const label = shortcutLabel(config, id);
  return label ? `${text} (${label})` : text;
}

/** True when the keyboard is really in a terminal or agent, not just in the highlighted Pane. */
export function isTerminalFocused(): boolean {
  return Boolean(document.activeElement?.closest('[data-terminal-pane="true"]'));
}
