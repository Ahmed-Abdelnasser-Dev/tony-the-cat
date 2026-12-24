/** Hears of changes on disk. The only place that talks to the watch commands. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../types";

/** A look is followed by a rest this many times as long, so that a storm of changes stays cheap. */
const REST = 4;
/** How long a file that may be half written is given. */
const SETTLE_MS = 400;

const listeners = new Map<string, Set<() => void>>();
let listening: Promise<unknown> | null = null;

/** The system's "not found", which the commands pass on: the file was moved or removed. */
export const isGone = (reason: string) => /\(os error [23]\)/.test(reason);

/** Time spent waiting in `settle`, which is no work and needs no rest after it. */
let settling = 0;
export const settle = () =>
  new Promise<void>((done) =>
    setTimeout(() => {
      settling += SETTLE_MS;
      done();
    }, SETTLE_MS),
  );

/** `read`, and once more after a moment if it fails and `again`: the file may be half written. */
export async function readingAgain<T>(again: boolean, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (!again) throw e;
    await settle();
    return read();
  }
}

/** The watched paths that still exist are found out on focus: a renamed parent says nothing. */
const checkOnFocus = () => void api.checkWatches().catch(() => {});

/** Listens for changes, once for as long as the app runs. */
function listen(): Promise<unknown> {
  window.addEventListener("focus", checkOnFocus);
  listening ??= api
    .onPathsChanged(({ paths }) => {
      for (const path of paths) for (const listener of [...(listeners.get(path) ?? [])]) listener();
    })
    .catch(() => {
      listening = null;
    });
  return listening;
}

/** Runs `look` one at a time. What is asked for meanwhile is done once, after a rest. */
function paced(look: () => unknown) {
  let busy = false;
  let again = false;
  let stopped = false;
  let rest: ReturnType<typeof setTimeout> | undefined;
  const run = async () => {
    if (stopped) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    const start = performance.now();
    const before = settling;
    try {
      await look();
    } catch {
      // What looks says itself when it fails.
    }
    rest = setTimeout(
      () => {
        busy = false;
        if (!again) return;
        again = false;
        void run();
      },
      REST * Math.max(0, performance.now() - start - (settling - before)),
    );
  };
  return {
    run: () => void run(),
    stop: () => {
      stopped = true;
      clearTimeout(rest);
    },
  };
}

/**
 * Watches `path` for as long as it is shown. `registered` is called once changes are heard, or
 * once it is known that they will not be. Returns how to stop.
 */
function watch(path: string, look: () => unknown, registered: (heard: boolean, run: () => void) => void): () => void {
  const { run, stop } = paced(look);
  let left = false;
  const here = listeners.get(path) ?? new Set();
  listeners.set(path, here.add(run));
  // Where changes cannot be heard, look again when the window is used.
  const onFocus = () => {
    if (!left) window.addEventListener("focus", run);
  };
  /** Settles with whether there is something to unwatch. */
  const watched = listen()
    .then(() => api.watchPath(path))
    .then(
      (live) => {
        if (!live) onFocus();
        if (!left) registered(true, run);
        return true;
      },
      () => {
        onFocus();
        if (!left) registered(false, run);
        return false;
      },
    );
  return () => {
    left = true;
    stop();
    window.removeEventListener("focus", run);
    here.delete(run);
    if (here.size === 0) listeners.delete(path);
    void watched.then((held) => {
      if (held) return api.unwatchPath(path).catch(() => {});
    });
  };
}

/**
 * Calls `onChange` when the file or folder changes. A promise from it holds the next call back.
 * `catchUp`: also once when the watch is in place, for what changed before that.
 */
export function useWatchedPath(
  path: string | null,
  onChange: () => unknown,
  { catchUp = false, onRegistered }: { catchUp?: boolean; onRegistered?: (path: string) => void } = {},
) {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (!path) return;
    const look = () => latest.current();
    return watch(path, look, (heard, run) => {
      onRegistered?.(path);
      if (heard && catchUp) run();
    });
  }, [path]);
}

/**
 * For a viewer that reads the file again for each new `version` and says `read(version)` once it
 * has shown it, or that it cannot: until then no newer version is asked for. `ready` once the
 * file is watched, so that no change falls between the first read and the watch.
 */
export function useFileVersion(path: string | null) {
  const [version, setVersion] = useState(0);
  const [watched, setWatched] = useState<string | null>(null);
  const asked = useRef<{ version: number; done: () => void } | null>(null);
  const next = useRef(0);
  useWatchedPath(
    path,
    () =>
      new Promise<void>((done) => {
        next.current += 1;
        asked.current = { version: next.current, done };
        setVersion(next.current);
      }),
    { onRegistered: setWatched },
  );
  const read = useCallback((shown: number) => {
    if (asked.current?.version === shown) asked.current.done();
  }, []);
  return { version, read, ready: path === null || watched === path };
}

/** For tests: forgets every watch and stops listening. */
export function resetFileWatch() {
  listeners.clear();
  listening = null;
  window.removeEventListener("focus", checkOnFocus);
}
