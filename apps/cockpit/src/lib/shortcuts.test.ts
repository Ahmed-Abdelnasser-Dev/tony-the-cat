import { describe, expect, it } from "vitest";
import { classifyGlobalShortcut, isGlobalShortcutChord } from "./shortcuts";

function keyEvent(overrides: Partial<KeyboardEvent> & { key: string; code?: string }) {
  return {
    type: "keydown",
    key: overrides.key,
    code: overrides.code,
    ctrlKey: Boolean(overrides.ctrlKey),
    shiftKey: Boolean(overrides.shiftKey),
    altKey: Boolean(overrides.altKey),
    metaKey: Boolean(overrides.metaKey),
  };
}

describe("classifyGlobalShortcut", () => {
  it("classifies Ctrl+Tab and Ctrl+Shift+Tab as workspace switcher actions", () => {
    expect(classifyGlobalShortcut(keyEvent({ key: "Tab", ctrlKey: true }))).toEqual({
      type: "workspace-switcher",
      delta: 1,
    });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "Tab", ctrlKey: true, shiftKey: true }))
    ).toEqual({
      type: "workspace-switcher",
      delta: -1,
    });
    // Plain Tab or Alt+Tab must not trigger
    expect(classifyGlobalShortcut(keyEvent({ key: "Tab" }))).toBeNull();
    expect(classifyGlobalShortcut(keyEvent({ key: "Tab", altKey: true }))).toBeNull();
  });

  it("classifies Ctrl+Alt+1..9 as direct workspace jump", () => {
    expect(
      classifyGlobalShortcut(keyEvent({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 0 });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "9", code: "Digit9", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 8 });
    // Works via code even if shifted/AltGr alters key
    expect(
      classifyGlobalShortcut(keyEvent({ key: "!", code: "Digit1", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 0 });
    // Digit0 is ignored
    expect(
      classifyGlobalShortcut(keyEvent({ key: "0", code: "Digit0", ctrlKey: true, altKey: true }))
    ).toBeNull();
  });

  it("classifies Ctrl+Alt+Arrows as spatial pane focus", () => {
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ArrowLeft", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "left" });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ArrowRight", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "right" });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ArrowUp", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "up" });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ArrowDown", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-focus-dir", direction: "down" });
    // Alt+Arrow alone passes through to shell/readline
    expect(classifyGlobalShortcut(keyEvent({ key: "ArrowLeft", altKey: true }))).toBeNull();
  });

  it("classifies Ctrl+Alt+[ and Ctrl+Alt+] as pane cycle", () => {
    expect(
      classifyGlobalShortcut(keyEvent({ key: "[", code: "BracketLeft", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "pane-cycle", delta: -1 });
    expect(
      classifyGlobalShortcut(
        keyEvent({ key: "]", code: "BracketRight", ctrlKey: true, altKey: true })
      )
    ).toEqual({ type: "pane-cycle", delta: 1 });
  });

  it("preserves existing palette, sidebar, usage, and focus shortcuts", () => {
    expect(classifyGlobalShortcut(keyEvent({ key: "k", ctrlKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(classifyGlobalShortcut(keyEvent({ key: "b", ctrlKey: true }))).toEqual({
      type: "toggle-sidebar",
    });
    expect(classifyGlobalShortcut(keyEvent({ key: "r", ctrlKey: true, altKey: true }))).toEqual({
      type: "open-usage",
    });
    expect(classifyGlobalShortcut(keyEvent({ key: "f", ctrlKey: true, altKey: true }))).toEqual({
      type: "toggle-focus",
    });
  });

  it("identifies global chords for terminal passthrough protection", () => {
    expect(isGlobalShortcutChord(keyEvent({ key: "Tab", ctrlKey: true }))).toBe(true);
    expect(
      isGlobalShortcutChord(keyEvent({ key: "ArrowRight", ctrlKey: true, altKey: true }))
    ).toBe(true);
    expect(isGlobalShortcutChord(keyEvent({ key: "c", ctrlKey: true }))).toBe(false);
  });

  it("matches physical key codes on non-Latin layouts and AltGr/remapped Ctrl+Alt chords", () => {
    // Non-Latin layout (e.g. Arabic) produces non-ASCII e.key while e.code stays physical
    expect(classifyGlobalShortcut(keyEvent({ key: "ن", code: "KeyK", ctrlKey: true }))).toEqual({
      type: "toggle-palette",
    });
    expect(classifyGlobalShortcut(keyEvent({ key: "لا", code: "KeyB", ctrlKey: true }))).toEqual({
      type: "toggle-sidebar",
    });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ق", code: "KeyR", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "open-usage" });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "ب", code: "KeyF", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "toggle-focus" });
    // Linux/WebKitGTK Ctrl+Alt remapping can emit Dead/Unidentified/symbols in e.key
    expect(
      classifyGlobalShortcut(keyEvent({ key: "®", code: "KeyR", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "open-usage" });
    expect(
      classifyGlobalShortcut(
        keyEvent({ key: "Unidentified", code: "ArrowRight", ctrlKey: true, altKey: true })
      )
    ).toEqual({ type: "pane-focus-dir", direction: "right" });
    expect(
      classifyGlobalShortcut(keyEvent({ key: "2", code: "Numpad2", ctrlKey: true, altKey: true }))
    ).toEqual({ type: "workspace-jump", index: 1 });
  });
});
