import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHORTCUTS,
  activeChords,
  checkChord,
  chordFromEvent,
  classifyShortcut,
  findConflict,
  formatChord,
  shortcutLabel,
  type Chord,
  type ShortcutConfig,
} from "./shortcuts";

function keyEvent(overrides: Partial<KeyboardEvent> & { key: string; code?: string }) {
  return {
    type: "keydown",
    key: overrides.key,
    code: overrides.code,
    ctrlKey: Boolean(overrides.ctrlKey),
    shiftKey: Boolean(overrides.shiftKey),
    altKey: Boolean(overrides.altKey),
    metaKey: Boolean(overrides.metaKey),
    getModifierState: overrides.getModifierState,
  };
}

const classify = (e: ReturnType<typeof keyEvent>) => classifyShortcut(e, DEFAULT_SHORTCUTS, false);
const inTerminal = (e: ReturnType<typeof keyEvent>) => classifyShortcut(e, DEFAULT_SHORTCUTS, true);
const chord = (over: Partial<Chord> & { key: string; code: string }): Chord => ({
  ctrl: false,
  alt: false,
  shift: false,
  meta: false,
  ...over,
});

describe("default shortcuts", () => {
  it("classifies Ctrl+Tab and Ctrl+Shift+Tab as workspace switcher actions", () => {
    expect(classify(keyEvent({ key: "Tab", ctrlKey: true }))).toEqual({
      type: "workspace-switcher",
      delta: 1,
    });
    expect(
      classify(keyEvent({ key: "Tab", ctrlKey: true, shiftKey: true }))
    ).toEqual({
      type: "workspace-switcher",
      delta: -1,
    });
    // Plain Tab or Alt+Tab must not trigger
    expect(classify(keyEvent({ key: "Tab" }))).toBeNull();
    expect(classify(keyEvent({ key: "Tab", altKey: true }))).toBeNull();
  });

  it("classifies Ctrl+Alt+1..9 as direct workspace jump", () => {
    expect(
      classify(keyEvent({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 0 });
    expect(
      classify(keyEvent({ key: "9", code: "Digit9", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 8 });
    // Works via code even if shifted/AltGr alters key
    expect(
      classify(keyEvent({ key: "!", code: "Digit1", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 0 });
    // Digit0 is ignored
    expect(
      classify(keyEvent({ key: "0", code: "Digit0", ctrlKey: true, altKey: true }))
    ).toBeNull();
  });

  it("classifies Ctrl+Alt+Arrows as spatial pane focus", () => {
    expect(
      classify(keyEvent({ key: "ArrowLeft", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "left" });
    expect(
      classify(keyEvent({ key: "ArrowRight", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "right" });
    expect(
      classify(keyEvent({ key: "ArrowUp", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "up" });
    expect(
      classify(keyEvent({ key: "ArrowDown", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "down" });
    // Alt+Arrow alone passes through to shell/readline
    expect(classify(keyEvent({ key: "ArrowLeft", altKey: true }))).toBeNull();
  });

  it("classifies Ctrl+Alt+[ and Ctrl+Alt+] as pane cycle", () => {
    expect(
      classify(keyEvent({ key: "[", code: "BracketLeft", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-cycle", delta: -1 });
    expect(
      classify(
        keyEvent({ key: "]", code: "BracketRight", ctrlKey: true, altKey: true })
      )
    ).toEqual({ type: "pane-cycle", delta: 1 });
  });

  it("preserves existing palette, sidebar, usage, and focus shortcuts", () => {
    expect(classify(keyEvent({ key: "k", ctrlKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(classify(keyEvent({ key: "b", ctrlKey: true }))).toEqual({
      type: "toggle-sidebar",
    });
    expect(classify(keyEvent({ key: "r", ctrlKey: true, altKey: true }))).toEqual({
      type: "open-usage",
    });
    expect(classify(keyEvent({ key: "f", ctrlKey: true, altKey: true }))).toEqual({
      type: "toggle-focus",
    });
  });

  it("gives Ctrl+K and Ctrl+B to a focused terminal, and keeps the others", () => {
    expect(inTerminal(keyEvent({ key: "k", code: "KeyK", ctrlKey: true }))).toBeNull();
    expect(inTerminal(keyEvent({ key: "b", code: "KeyB", ctrlKey: true }))).toBeNull();
    expect(inTerminal(keyEvent({ key: "c", ctrlKey: true }))).toBeNull();
    for (const run of [classify, inTerminal]) {
      expect(run(keyEvent({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true }))).toEqual({
        type: "toggle-palette",
      });
      expect(run(keyEvent({ key: "B", code: "KeyB", ctrlKey: true, shiftKey: true }))).toEqual({
        type: "toggle-sidebar",
      });
      expect(run(keyEvent({ key: "Tab", ctrlKey: true }))).toEqual({
        type: "workspace-switcher",
        delta: 1,
      });
    }
  });

  it("does nothing when shortcuts are turned off", () => {
    const off = { ...DEFAULT_SHORTCUTS, enabled: false };
    expect(classifyShortcut(keyEvent({ key: "Tab", ctrlKey: true }), off, false)).toBeNull();
    expect(activeChords(off)).toEqual([]);
  });

  it("leaves characters typed with AltGr alone", () => {
    const altGr = (k: string) => k === "AltGraph";
    expect(
      classify(
        keyEvent({ key: "€", code: "KeyF", ctrlKey: true, altKey: true, getModifierState: altGr })
      )
    ).toBeNull();
  });

  it("follows the letter, not the position, on other Latin layouts", () => {
    expect(classify(keyEvent({ key: "k", code: "KeyV", ctrlKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(classify(keyEvent({ key: "t", code: "KeyK", ctrlKey: true }))).toBeNull();
  });

  it("matches physical key codes on non-Latin layouts and AltGr/remapped Ctrl+Alt chords", () => {
    // Non-Latin layout (e.g. Arabic) produces non-ASCII e.key while e.code stays physical
    expect(classify(keyEvent({ key: "ن", code: "KeyK", ctrlKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(classify(keyEvent({ key: "لا", code: "KeyB", ctrlKey: true }))).toEqual({
      type: "toggle-sidebar",
    });
    expect(
      classify(keyEvent({ key: "ق", code: "KeyR", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "open-usage" });
    expect(
      classify(keyEvent({ key: "ب", code: "KeyF", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "toggle-focus" });
    // Linux/WebKitGTK Ctrl+Alt remapping can emit Dead/Unidentified/symbols in e.key
    expect(
      classify(keyEvent({ key: "®", code: "KeyR", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "open-usage" });
    expect(
      classify(
        keyEvent({ key: "Unidentified", code: "ArrowRight", ctrlKey: true, altKey: true })
      )
    ).toEqual({ type: "pane-focus-dir", direction: "right" });
    expect(
      classify(keyEvent({ key: "2", code: "Numpad2", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 1 });
  });
});

describe("editing shortcuts", () => {
  it("reads a chord from an event, ignoring lone modifiers", () => {
    expect(chordFromEvent(keyEvent({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(
      chordFromEvent(keyEvent({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true }))
    ).toEqual(chord({ key: "p", code: "KeyP", ctrl: true, shift: true }));
    // A non-Latin layout records the Latin letter of that key.
    expect(chordFromEvent(keyEvent({ key: "ن", code: "KeyK", ctrlKey: true }))?.key).toBe("k");
  });

  it("refuses keys that would break typing or the terminal clipboard", () => {
    expect(checkChord(chord({ key: "k", code: "KeyK" }))).toBe("needs-modifier");
    expect(checkChord(chord({ key: "K", code: "KeyK", shift: true }))).toBe("needs-modifier");
    expect(checkChord(chord({ key: "F8", code: "F8" }))).toBe("ok");
    expect(checkChord(chord({ key: "p", code: "KeyP", alt: true }))).toBe("ok");
    for (const c of [
      chord({ key: "c", code: "KeyC", ctrl: true }),
      chord({ key: "v", code: "KeyV", ctrl: true }),
      chord({ key: "c", code: "KeyC", ctrl: true, shift: true }),
      chord({ key: "v", code: "KeyV", ctrl: true, shift: true }),
      chord({ key: "a", code: "KeyA", ctrl: true, shift: true }),
      chord({ key: "Insert", code: "Insert", ctrl: true }),
      chord({ key: "Insert", code: "Insert", shift: true }),
    ]) {
      expect(checkChord(c), formatChord(c)).toBe("terminal-key");
    }
  });

  it("finds the action that already uses a key, including groups", () => {
    const self = { id: "usage", slot: "everywhere" } as const;
    const ctrlAlt = { ctrl: true, alt: true };
    expect(findConflict(DEFAULT_SHORTCUTS, chord({ key: "3", code: "Digit3", ...ctrlAlt }), self)).toEqual(
      { id: "workspace-jump", slot: "everywhere" }
    );
    expect(findConflict(DEFAULT_SHORTCUTS, chord({ key: "b", code: "KeyB", ctrl: true }), self)).toEqual(
      { id: "sidebar", slot: "outsideTerminal" }
    );
    expect(findConflict(DEFAULT_SHORTCUTS, chord({ key: "r", code: "KeyR", ...ctrlAlt }), self)).toBeNull();
  });

  it("labels the short key first, then the everywhere key, then nothing", () => {
    expect(shortcutLabel(DEFAULT_SHORTCUTS, "palette")).toBe("Ctrl+K");
    expect(shortcutLabel(DEFAULT_SHORTCUTS, "workspace-jump")).toBe("Ctrl+Alt+1-9");
    expect(shortcutLabel(DEFAULT_SHORTCUTS, "pane-direction")).toBe("Ctrl+Alt+Arrows");
    const palette = DEFAULT_SHORTCUTS.bindings.palette;
    const config = (over: Partial<typeof palette>): ShortcutConfig => ({
      enabled: true,
      bindings: { ...DEFAULT_SHORTCUTS.bindings, palette: { ...palette, ...over } },
    });
    expect(shortcutLabel(config({ outsideTerminal: null }), "palette")).toBe("Ctrl+Shift+P");
    expect(shortcutLabel(config({ outsideTerminal: null, everywhere: null }), "palette")).toBeNull();
    expect(shortcutLabel({ ...DEFAULT_SHORTCUTS, enabled: false }, "palette")).toBeNull();
  });

  it("lists every active key with groups expanded", () => {
    const chords = activeChords(DEFAULT_SHORTCUTS);
    expect(chords).toHaveLength(8 + 2 + 9 + 4);
    expect(chords.map(formatChord)).toEqual(
      expect.arrayContaining(["Ctrl+K", "Ctrl+Shift+Tab", "Ctrl+Alt+9", "Ctrl+Alt+Left"])
    );
  });
});

describe("text size keys", () => {
  const ctrl = (key: string, code: string, shiftKey = false) =>
    keyEvent({ key, code, ctrlKey: true, shiftKey });
  const size = (step: number) => ({ type: "text-size", step });

  it.each([
    ["Ctrl =", ctrl("=", "Equal"), 1],
    ["Ctrl Shift +", ctrl("+", "Equal", true), 1],
    ["Ctrl number pad +", ctrl("+", "NumpadAdd"), 1],
    ["Ctrl -", ctrl("-", "Minus"), -1],
    ["Ctrl number pad -", ctrl("-", "NumpadSubtract"), -1],
    ["Ctrl 0", ctrl("0", "Digit0"), 0],
    ["Ctrl number pad 0", ctrl("0", "Numpad0"), 0],
  ])("%s changes the text size, in a terminal too", (_name, e, step) => {
    expect(classify(e)).toEqual(size(step as number));
    expect(inTerminal(e)).toEqual(size(step as number));
  });

  it("leaves Ctrl Shift - to the terminal, where it means undo", () => {
    expect(inTerminal(ctrl("_", "Minus", true))).toBeNull();
  });

  it("gives way to a key the user gave to something else", () => {
    const config: ShortcutConfig = {
      enabled: true,
      bindings: {
        ...DEFAULT_SHORTCUTS.bindings,
        usage: { everywhere: chord({ ctrl: true, key: "0", code: "Digit0" }), outsideTerminal: null },
      },
    };
    expect(classifyShortcut(ctrl("0", "Digit0"), config, true)).toEqual({ type: "open-usage" });
  });

  it("is not claimed from web pages, which zoom with the same keys", () => {
    const claimed = activeChords(DEFAULT_SHORTCUTS).map(formatChord);
    expect(claimed).not.toContain("Ctrl++");
    expect(claimed).not.toContain("Ctrl+-");
    expect(claimed).not.toContain("Ctrl+0");
    expect(
      findConflict(DEFAULT_SHORTCUTS, chord({ ctrl: true, key: "-", code: "Minus" }), {
        id: "usage",
        slot: "everywhere",
      })
    ).toEqual({ id: "text-smaller", slot: "everywhere" });
  });

  it("reports a conflict when binding another action to Ctrl+Shift+Plus", () => {
    expect(
      findConflict(DEFAULT_SHORTCUTS, chord({ ctrl: true, shift: true, key: "+", code: "Equal" }), {
        id: "usage",
        slot: "everywhere",
      })
    ).toEqual({ id: "text-larger", slot: "everywhere" });
  });
});
