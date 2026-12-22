import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS, type Chord } from "./shortcuts";

const F8: Chord = { ctrl: false, alt: false, shift: false, meta: false, code: "F8", key: "F8" };

/** Loads the store as a fresh app start would. */
async function start() {
  vi.resetModules();
  return import("./shortcutStore");
}

describe("shortcut store", () => {
  beforeEach(() => localStorage.clear());

  it("saves only what differs from the defaults and restores it", async () => {
    const store = await start();
    store.setBinding("palette", "everywhere", F8);
    store.setBinding("usage", "everywhere", null);
    expect(JSON.parse(localStorage.getItem("tony-shortcuts")!)).toEqual({
      bindings: { palette: { everywhere: F8 }, usage: { everywhere: null } },
    });

    const again = await start();
    expect(again.getShortcutConfig().bindings.palette).toEqual({
      ...DEFAULT_SHORTCUTS.bindings.palette,
      everywhere: F8,
    });
    expect(again.getShortcutConfig().bindings.usage.everywhere).toBeNull();
    expect(again.getShortcutConfig().bindings.sidebar).toEqual(DEFAULT_SHORTCUTS.bindings.sidebar);
  });

  it("resets one shortcut or all of them", async () => {
    const store = await start();
    store.setBinding("palette", "everywhere", F8);
    store.setBinding("usage", "everywhere", null);
    store.resetShortcut("usage");
    expect(store.getShortcutConfig().bindings.usage).toEqual(DEFAULT_SHORTCUTS.bindings.usage);
    expect(store.getShortcutConfig().bindings.palette.everywhere).toEqual(F8);
    store.setShortcutsEnabled(false);
    store.resetAllShortcuts();
    expect(store.getShortcutConfig()).toEqual(DEFAULT_SHORTCUTS);
    expect(localStorage.getItem("tony-shortcuts")).toBeNull();
  });

  it("keeps changes while everything is switched off", async () => {
    const store = await start();
    store.setBinding("palette", "everywhere", F8);
    store.setShortcutsEnabled(false);
    const again = await start();
    expect(again.getShortcutConfig().enabled).toBe(false);
    again.setShortcutsEnabled(true);
    expect(again.getShortcutConfig().bindings.palette.everywhere).toEqual(F8);
  });

  it.each([
    "{not json",
    "null",
    "[]",
    JSON.stringify({ enabled: "no", bindings: { nope: { everywhere: F8 }, palette: 3 } }),
    JSON.stringify({ bindings: { palette: { everywhere: { key: 1 }, elsewhere: F8 } } }),
    JSON.stringify({ bindings: { palette: { everywhere: { ...F8, code: "KeyK", key: "k" } } } }),
  ])("falls back to the defaults for unusable data %#", async (raw) => {
    localStorage.setItem("tony-shortcuts", raw);
    const store = await start();
    expect(store.getShortcutConfig()).toEqual(DEFAULT_SHORTCUTS);
  });

  it("turns shortcuts off while a key is being recorded and tells listeners", async () => {
    const store = await start();
    const listener = vi.fn();
    const stop = store.subscribeShortcuts(listener);
    store.setShortcutRecording(true);
    expect(store.isShortcutRecording()).toBe(true);
    expect(store.getShortcutConfig().enabled).toBe(false);
    store.setShortcutRecording(false);
    expect(store.getShortcutConfig().enabled).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    store.setShortcutsEnabled(false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("still works when storage is unavailable", async () => {
    const store = await start();
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    store.setBinding("palette", "everywhere", F8);
    expect(store.getShortcutConfig().bindings.palette.everywhere).toEqual(F8);
    spy.mockRestore();
  });
});
