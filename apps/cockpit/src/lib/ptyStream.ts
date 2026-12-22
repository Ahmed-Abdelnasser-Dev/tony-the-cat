import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface PtyOutputEvent {
  pane_id: string;
  data_b64: string;
  session?: number;
  /** Position of the last byte in that session's output. */
  end?: number;
}

export interface PtyExitEvent {
  pane_id: string;
  code: number | null;
}

export interface PtyHandlers {
  onOutput(event: PtyOutputEvent): void;
  onExit(event: PtyExitEvent): void;
}

const panes = new Map<string, Set<PtyHandlers>>();
let listening: Promise<UnlistenFn[]> | null = null;

async function startListening(): Promise<UnlistenFn[]> {
  const results = await Promise.allSettled([
    listen<PtyOutputEvent>("pty-output", ({ payload }) => {
      panes.get(payload.pane_id)?.forEach((h) => h.onOutput(payload));
    }),
    listen<PtyExitEvent>("pty-exit", ({ payload }) => {
      panes.get(payload.pane_id)?.forEach((h) => h.onExit(payload));
    }),
  ]);
  const stops = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) {
    stops.forEach((stop) => stop());
    throw failed.reason;
  }
  return stops;
}

function remove(paneId: string, handlers: PtyHandlers) {
  const set = panes.get(paneId);
  if (!set?.delete(handlers)) return;
  if (set.size === 0) panes.delete(paneId);
  if (panes.size > 0 || !listening) return;
  const stopping = listening;
  listening = null;
  void stopping.then((stops) => stops.forEach((stop) => stop())).catch(() => {});
}

/**
 * Delivers one Pane's output and exit. All Panes share a single listener, so a busy
 * terminal costs the others nothing. Resolves once events are arriving.
 */
export async function subscribePty(paneId: string, handlers: PtyHandlers): Promise<() => void> {
  const set = panes.get(paneId) ?? new Set();
  panes.set(paneId, set);
  set.add(handlers);
  const mine = (listening ??= startListening());
  try {
    await mine;
  } catch (err) {
    if (listening === mine) listening = null;
    remove(paneId, handlers);
    throw err;
  }
  return () => remove(paneId, handlers);
}

/** The part of `bytes`, which stop at position `end`, that a replay up to `replayedEnd` did not show. */
export function unseenBytes(bytes: Uint8Array, end: number, replayedEnd: number): Uint8Array {
  const unseen = Math.min(bytes.length, Math.max(0, end - replayedEnd));
  return bytes.subarray(bytes.length - unseen);
}
