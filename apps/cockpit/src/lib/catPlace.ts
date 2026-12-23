import { useEffect, useId, useSyncExternalStore } from "react";

/** Scenes on screen, oldest first. There is one cat: the newest scene has him, else his corner. */
let scenes: readonly string[] = [];
const listeners = new Set<() => void>();

function set(next: readonly string[]) {
  scenes = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether this scene has the cat. */
export function useCatInScene(): boolean {
  const id = useId();
  useEffect(() => {
    set([...scenes, id]);
    return () => set(scenes.filter((s) => s !== id));
  }, [id]);
  return useSyncExternalStore(subscribe, () => scenes[scenes.length - 1] === id);
}

export function useCatInCorner(): boolean {
  return useSyncExternalStore(subscribe, () => scenes.length === 0);
}
