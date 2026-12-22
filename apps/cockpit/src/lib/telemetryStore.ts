import { useSyncExternalStore } from "react";
import { api, type TelemetrySnapshot } from "../types";

const POLL_MS = 2000;

let latest: TelemetrySnapshot | null = null;
let asking = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const users = new Set<() => void>();

/** Shows this reading everywhere, for example the one that comes back from stopping a container. */
export function setTelemetry(snap: TelemetrySnapshot): void {
  latest = snap;
  users.forEach((notify) => notify());
}

/** Asks again only after an answer, so a slow one never overlaps the next. */
async function poll(): Promise<void> {
  asking = true;
  try {
    setTelemetry(await api.getTelemetry());
  } catch {
    // Keep the last reading; the next one may work.
  }
  asking = false;
  if (users.size > 0) timer = setTimeout(() => void poll(), POLL_MS);
}

function subscribe(notify: () => void): () => void {
  users.add(notify);
  if (users.size === 1 && !asking) void poll();
  return () => {
    users.delete(notify);
    if (users.size === 0) clearTimeout(timer);
  };
}

const ignore = () => () => {};
const read = () => latest;

/** The PC's readings. They are only taken while at least one user is `active`. */
export function useTelemetry(active: boolean): TelemetrySnapshot | null {
  return useSyncExternalStore(active ? subscribe : ignore, read);
}
