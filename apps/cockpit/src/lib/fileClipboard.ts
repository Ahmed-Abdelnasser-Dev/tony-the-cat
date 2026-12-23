import { useSyncExternalStore } from "react";

export interface FileClipboardState {
  mode: "copy" | "cut";
  paths: string[];
}

let state: FileClipboardState | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function getFileClipboard(): FileClipboardState | null {
  return state;
}

export function setFileClipboard(next: FileClipboardState | null) {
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
