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
