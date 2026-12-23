/** How all file explorers show files, and which folder each explorer Pane is in. */
import { useSyncExternalStore } from "react";

export type ExplorerView = "list" | "details" | "grid";
export type SortKey = "name" | "modified" | "size" | "type";

export interface ExplorerSettings {
  view: ExplorerView;
  sort: SortKey;
  descending: boolean;
  hidden: boolean;
}

const VIEWS: readonly ExplorerView[] = ["list", "details", "grid"];
const SORTS: readonly SortKey[] = ["name", "modified", "size", "type"];
/** Newest and largest come first until the user turns them around. */
const STARTS_DESCENDING: readonly SortKey[] = ["modified", "size"];

const SETTINGS_KEY = "tony-explorer";
const FOLDERS_KEY = "tony-explorer-folders";
const MAX_PANES = 50;

interface Folder {
  root: string;
  dir: string;
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: it still holds until the app closes.
  }
}

function readSettings(): ExplorerSettings {
  const saved = (read(SETTINGS_KEY) ?? {}) as Partial<ExplorerSettings>;
  const sort = SORTS.find((s) => s === saved.sort) ?? "name";
  return {
    view: VIEWS.find((v) => v === saved.view) ?? "list",
    sort,
    descending: typeof saved.descending === "boolean" ? saved.descending : STARTS_DESCENDING.includes(sort),
    hidden: saved.hidden === true,
  };
}

/** By Pane id, the one used last at the end. */
function readFolders(): Map<string, Folder> {
  const saved = read(FOLDERS_KEY);
  return new Map(Array.isArray(saved) ? (saved as [string, Folder][]) : []);
}

let settings = readSettings();
let folders = readFolders();
const listeners = new Set<() => void>();

function change(next: Partial<ExplorerSettings>) {
  settings = { ...settings, ...next };
  write(SETTINGS_KEY, settings);
  for (const listener of [...listeners]) listener();
}

export const setExplorerView = (view: ExplorerView) => change({ view });
export const setShowHidden = (hidden: boolean) => change({ hidden });
export const setSortDescending = (descending: boolean) => change({ descending });

export function setSortKey(sort: SortKey) {
  if (sort !== settings.sort) change({ sort, descending: STARTS_DESCENDING.includes(sort) });
}

export function useExplorerSettings(): ExplorerSettings {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => settings
  );
}

export function rememberFolder(paneId: string, root: string, dir: string) {
  folders.delete(paneId);
  folders.set(paneId, { root, dir });
  for (const oldest of folders.keys()) {
    if (folders.size <= MAX_PANES) break;
    folders.delete(oldest);
  }
  write(FOLDERS_KEY, [...folders]);
}

/** The folder this Pane was in, if it showed the same project then. */
export function recallFolder(paneId: string, root: string): string | null {
  const folder = folders.get(paneId);
  return folder?.root === root ? folder.dir : null;
}

/** For tests: forgets what is in memory and reads what was saved, as a restart does. */
export function resetExplorerSettings() {
  settings = readSettings();
  folders = readFolders();
}
