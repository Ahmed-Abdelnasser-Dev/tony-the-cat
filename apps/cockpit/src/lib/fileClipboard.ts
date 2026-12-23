import { useSyncExternalStore } from "react";

export interface FileClipboardState {
  mode: "copy" | "cut";
  paths: string[];
}

let state: FileClipboardState | null = null;
let version = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function getFileClipboard(): FileClipboardState | null {
  return state;
}

/** Grows each time something is put in the clipboard, so "newer" can be told. */
export function getFileClipboardVersion(): number {
  return version;
}

export function setFileClipboard(next: FileClipboardState | null) {
  version += 1;
  state = next && next.paths.length > 0 ? { mode: next.mode, paths: [...next.paths] } : null;
  notify();
}

export function clearFileClipboard() {
  if (state === null) return;
  state = null;
  notify();
}

export function useFileClipboard(): FileClipboardState | null {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => listeners.delete(onStoreChange);
    },
    getFileClipboard,
    getFileClipboard
  );
}
