/** Hears of changes on disk. The only place that talks to the watch commands. */
import { useEffect, useRef, useState } from "react";
import { api } from "../types";

/** A look is followed by a rest this many times as long, so that a storm of changes stays cheap. */
const REST = 4;

const listeners = new Map<string, Set<() => void>>();
let listening: Promise<unknown> | null = null;

/** Listens for changes, once for as long as the app runs. */
function listen(): Promise<unknown> {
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
      REST * (performance.now() - start),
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

/** Watches `path` for as long as it is shown. Returns how to stop. */
function watch(path: string, look: () => unknown): () => void {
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
        return true;
      },
      () => {
        onFocus();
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

/** Calls `onChange` when the file or folder changes. A promise from it holds the next call back. */
export function useWatchedPath(path: string | null, onChange: () => unknown) {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (path) return watch(path, () => latest.current());
  }, [path]);
}

/** A number that goes up each time the file changes, to read it again. */
export function useFileVersion(path: string | null): number {
  const [version, setVersion] = useState(0);
  useWatchedPath(path, () => setVersion((v) => v + 1));
  return version;
}

/** For tests: forgets every watch and stops listening. */
export function resetFileWatch() {
  listeners.clear();
  listening = null;
}
