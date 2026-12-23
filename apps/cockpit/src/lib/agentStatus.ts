import { useSyncExternalStore } from "react";
import type { SessionMark } from "../components/ui/StatusMark";
import { api, type AgentStatus, type DesktopPane } from "../types";

export interface Question {
  paneId: string;
  message: string | null;
}

type Marks = Readonly<Record<string, SessionMark>>;

const statuses = new Map<string, AgentStatus>();
/** Done sessions the user has looked at. */
const seen = new Set<string>();
/** Exit code of sessions that ended by themselves. */
const ended = new Map<string, number | null>();
/** Sessions that ask, in the order they began to. */
const asking = new Map<string, string | null>();

let marks: Marks = {};
let questions: readonly Question[] = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Ctrl+C ends many programs with 130, which is not an error. */
const isFailure = (code: number | null) => code !== null && code !== 0 && code !== 130;

/** A session without an entry has said nothing about itself. */
function markOf(paneId: string): SessionMark | undefined {
  if (ended.has(paneId)) return isFailure(ended.get(paneId) ?? null) ? "failed" : null;
  const status = statuses.get(paneId);
  if (!status) return undefined;
  if (status.state === "working") return "working";
  if (status.state === "blocked") return "needs-you";
  return status.state === "done" && !seen.has(paneId) ? "done" : null;
}

function update(paneId: string) {
  const next = markOf(paneId);
  const had = paneId in marks;
  if (had !== (next !== undefined) || marks[paneId] !== next) {
    const { [paneId]: _, ...rest } = marks;
    marks = next === undefined ? rest : { ...rest, [paneId]: next };
  }
  const list = [...asking].map(([id, message]) => ({ paneId: id, message }));
  const same =
    list.length === questions.length &&
    list.every((q, i) => q.paneId === questions[i].paneId && q.message === questions[i].message);
  if (!same) questions = list;
  for (const listener of [...listeners]) listener();
}

function setStatus(paneId: string, status: AgentStatus | null) {
  if (status) statuses.set(paneId, status);
  else statuses.delete(paneId);
  seen.delete(paneId);
  if (status?.state === "blocked") asking.set(paneId, status.message ?? null);
  else asking.delete(paneId);
  update(paneId);
}

/** Starts listening. Call it once, for the whole window. */
export function startAgentStatus(): () => void {
  let stopped = false;
  const stops: (() => void)[] = [];
  const keep = (stop: () => void) => (stopped ? stop() : void stops.push(stop));
  const newer = new Set<string>();
  void (async () => {
    keep(
      await api.onAgentStatus(({ pane_id, status }) => {
        newer.add(pane_id);
        setStatus(pane_id, status);
      })
    );
    keep(await api.onPtyExit(({ pane_id, code }) => noteEnded(pane_id, code)));
    const known = await api.getAgentStatuses();
    if (stopped) return;
    for (const [paneId, status] of Object.entries(known ?? {})) {
      if (!newer.has(paneId)) setStatus(paneId, status);
    }
  })().catch(() => {
    // Without it, sessions show "Running".
  });
  return () => {
    stopped = true;
    stops.forEach((stop) => stop());
  };
}

export function noteSeen(paneId: string) {
  if (statuses.get(paneId)?.state !== "done" || seen.has(paneId)) return;
  seen.add(paneId);
  update(paneId);
}

export function noteEnded(paneId: string, code: number | null) {
  ended.set(paneId, code);
  update(paneId);
}

/** The session began, was closed or went to sleep: how it ended before no longer matters. */
export function noteStarted(paneId: string) {
  if (ended.delete(paneId)) update(paneId);
}

/** Forgets marks and exit codes of every Pane that is no longer open. */
export function keepSessionMarks(openPaneIds: readonly string[]) {
  const open = new Set(openPaneIds);
  const gone = new Set<string>();
  for (const id of ended.keys()) if (!open.has(id)) gone.add(id);
  for (const id of statuses.keys()) if (!open.has(id)) gone.add(id);
  for (const id of seen) if (!open.has(id)) gone.add(id);
  for (const id of asking.keys()) if (!open.has(id)) gone.add(id);
  if (gone.size === 0) return;
  for (const id of gone) {
    ended.delete(id);
    statuses.delete(id);
    seen.delete(id);
    asking.delete(id);
    if (id in marks) {
      const { [id]: _, ...rest } = marks;
      marks = rest;
    }
  }
  const list = [...asking].map(([id, message]) => ({ paneId: id, message }));
  const same =
    list.length === questions.length &&
    list.every((q, i) => q.paneId === questions[i].paneId && q.message === questions[i].message);
  if (!same) questions = list;
  for (const listener of [...listeners]) listener();
}

export function endedCode(paneId: string): number | null {
  return ended.get(paneId) ?? null;
}

export function markFor(pane: DesktopPane, from: Marks): SessionMark {
  if (pane.id in from) return from[pane.id];
  return pane.running ? "running" : null;
}

export function useMark(pane: DesktopPane): SessionMark {
  return useSyncExternalStore(subscribe, () => markFor(pane, marks));
}

/** Every session that has something to say, by Pane. */
export function useSessionMarks(): Marks {
  return useSyncExternalStore(subscribe, () => marks);
}

export function useQuestions(): readonly Question[] {
  return useSyncExternalStore(subscribe, () => questions);
}

const URGENCY: SessionMark[] = ["needs-you", "failed", "done", "working", "running"];

export function mostUrgent(all: SessionMark[]): SessionMark {
  return URGENCY.find((mark) => all.includes(mark)) ?? null;
}
