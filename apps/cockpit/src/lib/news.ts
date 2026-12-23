import { useSyncExternalStore } from "react";

export interface News {
  /** Bad news stays until it is closed, the rest goes by itself. */
  kind: "good" | "bad" | "note";
  text: string;
}

const SHOWN_MS = 4000;

let news: News | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: News | null) {
  clearTimeout(timer);
  news = next;
  if (next && next.kind !== "bad") timer = setTimeout(closeNews, SHOWN_MS);
  for (const listener of [...listeners]) listener();
}

/** Tony says it. The newest replaces the one before, but a short note does not hide an error. */
export function tell(kind: News["kind"], text: string) {
  if (news?.kind === "bad" && kind !== "bad") return;
  set({ kind, text });
}

export function closeNews() {
  set(null);
}

export function getNews(): News | null {
  return news;
}

export function useNews(): News | null {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, getNews);
}
