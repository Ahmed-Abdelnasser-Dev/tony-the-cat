import { useSyncExternalStore } from "react";

export const TEXT_MIN = 8,
  TEXT_MAX = 28,
  TEXT_NORMAL = 13;

/** One step larger or smaller; 0 is normal. */
export type TextStep = 1 | -1 | 0;

const KEY = "tony-text-size";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function read(): Map<string, number> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return new Map(
      Object.entries(stored ?? {}).filter(
        (entry): entry is [string, number] =>
          Number.isInteger(entry[1]) && entry[1] >= TEXT_MIN && entry[1] <= TEXT_MAX
      )
    );
  } catch {
    return new Map();
  }
}

/** Only the panes whose size is not the normal one. */
const sizes = read();

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(sizes)));
  } catch {
    // Storage blocked: the change still applies until the app closes.
  }
  for (const listener of [...listeners]) listener();
}

export function textSize(paneId: string): number {
  return sizes.get(paneId) ?? TEXT_NORMAL;
}

export function useTextSize(paneId: string): number {
  return useSyncExternalStore(subscribe, () => textSize(paneId));
}

export function changeTextSize(paneId: string, step: TextStep): void {
  const before = textSize(paneId);
  const next =
    step === 0 ? TEXT_NORMAL : Math.min(TEXT_MAX, Math.max(TEXT_MIN, before + step));
  if (next === before) return;
  if (next === TEXT_NORMAL) sizes.delete(paneId);
  else sizes.set(paneId, next);
  save();
}

/** Forgets the size of every pane that is not in the list. */
export function keepTextSizes(openPaneIds: readonly string[]): void {
  const open = new Set(openPaneIds);
  const gone = [...sizes.keys()].filter((id) => !open.has(id));
  if (gone.length === 0) return;
  for (const id of gone) sizes.delete(id);
  save();
}
