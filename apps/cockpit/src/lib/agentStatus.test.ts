import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AgentStatusPayload, DesktopPane } from "../types";

const events = vi.hoisted(() => ({
  status: (_: unknown) => {},
  exit: (_: unknown) => {},
  existing: vi.fn(),
}));

vi.mock("../types", () => ({
  api: {
    getAgentStatuses: events.existing,
    onAgentStatus: async (cb: (p: unknown) => void) => ((events.status = cb), () => {}),
    onPtyExit: async (cb: (p: unknown) => void) => ((events.exit = cb), () => {}),
  },
}));

type Module = typeof import("./agentStatus");
let store: Module;

const say = (pane_id: string, status: AgentStatusPayload["status"]) =>
  act(() => events.status({ pane_id, status }));
const exit = (pane_id: string, code: number | null) => act(() => events.exit({ pane_id, code }));
const pane = (id: string, running = true) =>
  ({ id, running, title: id, kind: { type: "terminal", shell_id: null }, cwd: null }) as DesktopPane;

beforeEach(async () => {
  vi.resetModules();
  events.existing.mockReset().mockResolvedValue({});
  store = await import("./agentStatus");
  await act(async () => void store.startAgentStatus());
});

it("starts with what agents said before the window opened, but newer events win", async () => {
  vi.resetModules();
  let answer: (v: unknown) => void = () => {};
  events.existing.mockReturnValue(new Promise((r) => (answer = r)));
  store = await import("./agentStatus");
  await act(async () => void store.startAgentStatus());
  say("a", { state: "done" });
  await act(async () => answer({ a: { state: "working" }, b: { state: "working" } }));
  const { result } = renderHook(() => store.useSessionMarks());
  expect(result.current).toEqual({ a: "done", b: "working" });
});

it("shows each state, and running for a program that says nothing", () => {
  const { result } = renderHook(() => store.useMark(pane("a")));
  expect(result.current).toBe("running");
  say("a", { state: "working" });
  expect(result.current).toBe("working");
  say("a", { state: "blocked", message: "approve?" });
  expect(result.current).toBe("needs-you");
  say("a", { state: "done" });
  expect(result.current).toBe("done");
  say("a", { state: "idle" });
  expect(result.current).toBeNull();
  say("a", null);
  expect(result.current).toBe("running");
});

it("an event for one session does not redraw another", () => {
  let draws = 0;
  renderHook(() => {
    draws += 1;
    return store.useMark(pane("b"));
  });
  say("a", { state: "working" });
  expect(draws).toBe(1);
});

it("seen takes away Done only, until the next one", () => {
  const { result } = renderHook(() => store.useMark(pane("a")));
  say("a", { state: "blocked" });
  act(() => store.noteSeen("a"));
  expect(result.current).toBe("needs-you");
  say("a", { state: "done" });
  act(() => store.noteSeen("a"));
  expect(result.current).toBeNull();
  say("a", { state: "working" });
  say("a", { state: "done" });
  expect(result.current).toBe("done");
});

it("lists questions, the oldest first", () => {
  const { result } = renderHook(() => store.useQuestions());
  say("b", { state: "blocked", message: "first" });
  say("a", { state: "blocked" });
  say("b", { state: "blocked", message: "first, more" });
  expect(result.current).toEqual([
    { paneId: "b", message: "first, more" },
    { paneId: "a", message: null },
  ]);
  say("b", { state: "working" });
  expect(result.current).toEqual([{ paneId: "a", message: null }]);
});

it("an error at the end is marked until the session starts again", () => {
  const { result } = renderHook(() => store.useMark(pane("a")));
  exit("a", 1);
  expect(result.current).toBe("failed");
  expect(store.endedCode("a")).toBe(1);
  act(() => store.noteStarted("a"));
  expect(result.current).toBe("running");
  expect(store.endedCode("a")).toBeNull();
});

it.each([0, 130, null])("ending with %s is not an error, and is no longer running", (code) => {
  const { result } = renderHook(() => store.useMark(pane("a")));
  exit("a", code);
  expect(result.current).toBeNull();
});

it("picks the most urgent mark", () => {
  const all = [null, "running", "working", "done", "failed", "needs-you"] as const;
  for (let i = 1; i < all.length; i++) {
    expect(store.mostUrgent([...all.slice(0, i + 1)])).toBe(all[i]);
  }
  expect(store.mostUrgent([])).toBeNull();
});

it("forgets exit marks and statuses of closed panes while keeping open ones", () => {
  exit("closed", 1);
  exit("open", 2);
  say("closed", { state: "blocked", message: "help?" });
  expect(store.endedCode("closed")).toBe(1);
  expect(store.endedCode("open")).toBe(2);

  act(() => store.keepSessionMarks(["open"]));
  expect(store.endedCode("closed")).toBeNull();
  expect(store.endedCode("open")).toBe(2);
  expect(store.useQuestions).toBeDefined();
  const { result: marks } = renderHook(() => store.useSessionMarks());
  expect(marks.current["closed"]).toBeUndefined();
  expect(marks.current["open"]).toBe("failed");
});
