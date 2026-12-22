import { useSyncExternalStore } from "react";
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_IDS,
  checkChord,
  isGroupChord,
  type Binding,
  type Chord,
  type ShortcutConfig,
  type ShortcutId,
  type ShortcutSlot,
} from "./shortcuts";

const STORAGE_KEY = "tony-shortcuts";
const SLOTS: ShortcutSlot[] = ["everywhere", "outsideTerminal"];

/** What is stored: only the differences from the defaults. */
interface StoredShortcuts {
  enabled?: false;
  bindings?: Partial<Record<ShortcutId, Partial<Binding>>>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function sameChord(a: Chord | null, b: Chord | null): boolean {
  return JSON.stringify(a && normalized(a)) === JSON.stringify(b && normalized(b));
}

const normalized = ({ ctrl, alt, shift, meta, code, key }: Chord): Chord => ({
  ctrl,
  alt,
  shift,
  meta,
  code,
  key,
});

/** Returns undefined for anything that is not a usable chord for this binding. */
function parseChord(raw: unknown, fallback: Chord | null): Chord | null | undefined {
  if (raw === null) return null;
  if (!isRecord(raw)) return undefined;
  const c = raw as unknown as Chord;
  const flags = [c.ctrl, c.alt, c.shift, c.meta];
  if (!flags.every((f) => typeof f === "boolean")) return undefined;
  if (typeof c.code !== "string" || typeof c.key !== "string" || !c.key) return undefined;
  const group = fallback && isGroupChord(fallback) ? fallback.code : null;
  if (isGroupChord(c) ? c.code !== group : group !== null) return undefined;
  return checkChord(c) === "ok" ? normalized(c) : undefined;
}

function load(): ShortcutConfig {
  const config: ShortcutConfig = {
    enabled: true,
    bindings: { ...DEFAULT_SHORTCUTS.bindings },
  };
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
  } catch {
    return config;
  }
  if (!isRecord(raw)) return config;
  if (raw.enabled === false) config.enabled = false;
  if (!isRecord(raw.bindings)) return config;
  for (const id of SHORTCUT_IDS) {
    const saved = raw.bindings[id];
    if (!isRecord(saved)) continue;
    const binding = { ...DEFAULT_SHORTCUTS.bindings[id] };
    for (const slot of SLOTS) {
      if (!(slot in saved)) continue;
      const chord = parseChord(saved[slot], binding[slot] ?? binding.everywhere);
      if (chord !== undefined) binding[slot] = chord;
    }
    config.bindings[id] = binding;
  }
  return config;
}

function save(config: ShortcutConfig) {
  const stored: StoredShortcuts = {};
  if (!config.enabled) stored.enabled = false;
  for (const id of SHORTCUT_IDS) {
    for (const slot of SLOTS) {
      const chord = config.bindings[id][slot];
      if (sameChord(chord, DEFAULT_SHORTCUTS.bindings[id][slot])) continue;
      stored.bindings ??= {};
      stored.bindings[id] = { ...stored.bindings[id], [slot]: chord };
    }
  }
  try {
    if (Object.keys(stored).length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage full or blocked: the change still applies until the app closes.
  }
}

let current = load();
let recording = false;
/** What key handling sees: everything is off while a new key is being recorded. */
let effective = current;
const listeners = new Set<() => void>();

function publish() {
  effective = recording ? { ...current, enabled: false } : current;
  for (const listener of [...listeners]) listener();
}

function update(next: ShortcutConfig) {
  current = next;
  save(next);
  publish();
}

export function getShortcutConfig(): ShortcutConfig {
  return effective;
}

export function subscribeShortcuts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The user's shortcuts, for showing them. Not affected by recording. */
export function useShortcutConfig(): ShortcutConfig {
  return useSyncExternalStore(subscribeShortcuts, () => current);
}

export function setBinding(id: ShortcutId, slot: ShortcutSlot, chord: Chord | null) {
  update({
    ...current,
    bindings: { ...current.bindings, [id]: { ...current.bindings[id], [slot]: chord } },
  });
}

export function resetShortcut(id: ShortcutId) {
  update({ ...current, bindings: { ...current.bindings, [id]: DEFAULT_SHORTCUTS.bindings[id] } });
}

export function resetAllShortcuts() {
  update(DEFAULT_SHORTCUTS);
}

export function setShortcutsEnabled(enabled: boolean) {
  update({ ...current, enabled });
}

export function setShortcutRecording(on: boolean) {
  if (recording === on) return;
  recording = on;
  publish();
}

export function isShortcutRecording(): boolean {
  return recording;
}
