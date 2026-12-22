import { useSyncExternalStore } from "react";

const STORAGE_KEY = "tony-copy-on-select";
const listeners = new Set<() => void>();

function load(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

let current = load();

/** Whether selecting text in a terminal copies it when the mouse is released. */
export function getCopyOnSelect(): boolean {
  return current;
}

export function setCopyOnSelect(on: boolean) {
  current = on;
  try {
    if (on) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, "off");
  } catch {
    // Storage blocked: the change still applies until the app closes.
  }
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useCopyOnSelect(): boolean {
  return useSyncExternalStore(subscribe, getCopyOnSelect);
}
