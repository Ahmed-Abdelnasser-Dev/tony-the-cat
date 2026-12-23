/** Copy, move and trash jobs. Held outside any Pane, so they live on when a view is left. */
import { useSyncExternalStore } from "react";
import { api, type FileJobEvent, type FileJobKind } from "../types";
import {
  clearFileClipboard,
  getFileClipboard,
  getFileClipboardVersion,
  setFileClipboard,
} from "./fileClipboard";
import { tell } from "./news";
import { parentDir } from "./paths";

/** A job quicker than this is never shown. */
const SHOWN_AFTER_MS = 400;

interface Started {
  sources: string[];
  destDir: string | null;
  /** The clipboard's version when a cut was taken out of it for this job. */
  cutAt?: number;
}

export interface JobEnd {
  destDir: string | null;
  /** The folders whose content may have changed. */
  folders: string[];
  results: string[];
}

/** What the running jobs are doing, by id. */
const jobs = new Map<string, FileJobEvent>();
/** What this window asked of them. A job from before a reload has none. */
const started = new Map<string, Started>();
/** Ends that came before the id of their job did. */
const unclaimed = new Map<string, FileJobEvent>();
let starting = 0;

/** Jobs that have run long enough to be shown, and the timers of the rest. */
const due = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let shown: FileJobEvent[] = [];

const listeners = new Set<() => void>();
const endListeners = new Set<(end: JobEnd) => void>();
let watching: Promise<unknown> | null = null;

function publish() {
  shown = [...jobs.values()].filter((job) => due.has(job.id));
  for (const listener of [...listeners]) listener();
}

const items = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;

const DONE = {
  copy: (n: number) => `Copied ${items(n)}`,
  move: (n: number) => `Moved ${items(n)}`,
  trash: (n: number) => `Moved ${items(n)} to Trash`,
};
const NAMES: Record<FileJobKind, string> = { copy: "Copy", move: "Move", trash: "Move to Trash" };

function finish(job: FileJobEvent) {
  const asked = started.get(job.id);
  started.delete(job.id);
  const progress = `${job.items_done} of ${job.items_total} finished.`;
  if (job.state === "done") tell("good", DONE[job.kind](job.items_total));
  else if (job.state === "cancelled") tell("note", `${NAMES[job.kind]} cancelled. ${progress}`);
  else tell("bad", `${job.error}. ${progress}`);

  if (job.state !== "done" && asked && asked.cutAt === getFileClipboardVersion() && !getFileClipboard()) {
    setFileClipboard({ mode: "cut", paths: asked.sources.slice(job.items_done) });
  }

  const folders = [asked?.destDir, ...[...(asked?.sources ?? []), ...job.results].map(parentDir)];
  const end: JobEnd = {
    destDir: asked?.destDir ?? null,
    folders: [...new Set(folders.filter((dir): dir is string => Boolean(dir)))],
    results: job.results,
  };
  for (const listener of [...endListeners]) listener(end);
}

function apply(job: FileJobEvent) {
  if (job.state === "running") {
    jobs.set(job.id, job);
    if (!due.has(job.id) && !timers.has(job.id)) {
      timers.set(
        job.id,
        setTimeout(() => {
          timers.delete(job.id);
          due.add(job.id);
          publish();
        }, SHOWN_AFTER_MS),
      );
    }
    publish();
    return;
  }
  clearTimeout(timers.get(job.id));
  timers.delete(job.id);
  due.delete(job.id);
  jobs.delete(job.id);
  publish();
  if (starting > 0 && !started.has(job.id)) unclaimed.set(job.id, job);
  else finish(job);
}

/** Listens for jobs, once for as long as the app runs. */
export function watchJobs(): Promise<unknown> {
  watching ??= api.onFileJob(apply).catch(() => {
    watching = null;
  });
  return watching;
}

export async function startJob(
  kind: FileJobKind,
  sources: string[],
  destDir: string | null,
  cutAt?: number,
): Promise<void> {
  starting += 1;
  try {
    await watchJobs();
    const id = await api.startFileJob(kind, sources, destDir);
    started.set(id, { sources, destDir, cutAt });
    const ended = unclaimed.get(id);
    if (ended) {
      unclaimed.delete(id);
      finish(ended);
    }
  } catch (e) {
    if (cutAt === getFileClipboardVersion() && !getFileClipboard()) {
      setFileClipboard({ mode: "cut", paths: sources });
    }
    tell("bad", String(e));
  } finally {
    starting -= 1;
    if (starting === 0) {
      const others = [...unclaimed.values()];
      unclaimed.clear();
      others.forEach(finish);
    }
  }
}

/** Copies or moves what is in the clipboard. A cut leaves it at once, so it runs only once. */
export function pasteClipboard(destDir: string): Promise<void> {
  const clipboard = getFileClipboard();
  if (!clipboard) return Promise.resolve();
  if (clipboard.mode === "copy") return startJob("copy", clipboard.paths, destDir);
  clearFileClipboard();
  return startJob("move", clipboard.paths, destDir, getFileClipboardVersion());
}

export function cancelJob(id: string) {
  void api.cancelFileJob(id).catch((e) => tell("bad", String(e)));
}

export function onJobEnd(listener: (end: JobEnd) => void): () => void {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}

export function getFileJobs(): FileJobEvent[] {
  return shown;
}

export function useFileJobs(): FileJobEvent[] {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, getFileJobs);
}

/** For tests: forgets every job and stops listening. */
export function resetFileJobs() {
  timers.forEach(clearTimeout);
  for (const held of [jobs, started, unclaimed, due, timers]) held.clear();
  starting = 0;
  watching = null;
  publish();
}
