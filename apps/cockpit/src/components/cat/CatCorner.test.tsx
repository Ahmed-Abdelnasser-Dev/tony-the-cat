import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { noteEnded, noteStarted, startAgentStatus, useSessionMarks } from "../../lib/agentStatus";
import { closeNews, tell } from "../../lib/news";
import { api, type AgentStatusPayload } from "../../types";
import { pane, project } from "../frame/testData";
import { CatCorner, isInFront, type CatCornerProps } from "./CatCorner";
import { CatScene } from "./CatScene";

const claude = { type: "agent", agent: "claude" } as const;
let say: (paneId: string, status: AgentStatusPayload["status"]) => void;
let stop: () => void;

beforeEach(async () => {
  vi.spyOn(api, "onAgentStatus").mockImplementation(async (fn) => {
    say = (pane_id, status) => act(() => fn({ pane_id, status }));
    return () => {};
  });
  vi.spyOn(api, "onPtyExit").mockResolvedValue(() => {});
  vi.spyOn(api, "getAgentStatuses").mockResolvedValue({});
  stop = startAgentStatus();
  await act(async () => {});
});
afterEach(() => {
  for (const id of ["a", "b", "c"]) {
    say(id, null);
    act(() => noteStarted(id));
  }
  act(closeNews);
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const asks = (message: string) => ({ state: "blocked", message }) as const;

function renderCorner(over: Partial<CatCornerProps> = {}) {
  const props: CatCornerProps = {
    workspaces: [
      project("ws-1", "corner-shop", { panes: [pane("a", { kind: claude })] }),
      project("ws-2", "tony-the-cat", { panes: [pane("b", { kind: claude }), pane("c", { title: "pnpm dev" })] }),
    ],
    activeWorkspaceId: "ws-1",
    visiblePaneIds: ["a"],
    windowFocused: true,
    room: true,
    onGo: vi.fn(),
    ...over,
  };
  return { ...render(<CatCorner {...props} />), props };
}
const cat = () => screen.getByRole("button", { name: "Pet Tony" });
const mood = () => cat().querySelector("svg")!.getAttribute("data-mood");
const bubble = () => screen.queryByRole("button", { name: /has a question/ });

it("is calm and says nothing when nothing happens", () => {
  renderCorner();
  expect(mood()).toBe("calm");
  // Nothing to press but him.
  expect(screen.getAllByRole("button")).toEqual([cat()]);
});

it("says who asks and where, and goes there", async () => {
  const { props } = renderCorner();
  say("b", asks("Run the tests?"));
  expect(mood()).toBe("needs-you");
  expect(bubble()).toHaveTextContent("Claude has a question");
  expect(bubble()).toHaveTextContent("in tony-the-cat");
  await userEvent.click(bubble()!);
  expect(props.onGo).toHaveBeenCalledWith("ws-2", "b");
  say("b", { state: "working" });
  expect(bubble()).toBeNull();
  expect(mood()).toBe("working");
});

it("shows the oldest of several, and how many more", () => {
  renderCorner();
  say("c", asks("Which port?"));
  say("b", asks("Run the tests?"));
  expect(bubble()).toHaveTextContent("pnpm dev has a question");
  expect(bubble()).toHaveTextContent("1 more");
});

it("has no bubble for the session in front, or without room; his eyes stay green", () => {
  const { rerender, props } = renderCorner();
  say("a", asks("Run the tests?"));
  expect(bubble()).toBeNull();
  expect(mood()).toBe("needs-you");
  // Looking at another window.
  rerender(<CatCorner {...props} windowFocused={false} />);
  expect(bubble()).not.toBeNull();
  rerender(<CatCorner {...props} windowFocused={false} room={false} />);
  expect(bubble()).toBeNull();
  expect(mood()).toBe("needs-you");
});

it("knows what is in front", () => {
  expect(isInFront("a", { windowFocused: true, visiblePaneIds: ["a"] })).toBe(true);
  expect(isInFront("a", { windowFocused: false, visiblePaneIds: ["a"] })).toBe(false);
  expect(isInFront("a", { windowFocused: true, visiblePaneIds: ["b"] })).toBe(false);
});

it("a finished session counts as seen once it is in front", () => {
  const { result } = renderHook(() => useSessionMarks());
  const { rerender, props } = renderCorner({ windowFocused: false });
  say("a", { state: "done" });
  say("b", { state: "done" });
  expect(result.current).toMatchObject({ a: "done", b: "done" });
  rerender(<CatCorner {...props} windowFocused />);
  expect(result.current).toMatchObject({ a: null, b: "done" });
});

it("announces a question once, politely", () => {
  renderCorner();
  const live = document.querySelector('[aria-live="polite"]')!;
  say("b", asks("Run the tests?"));
  expect(live).toHaveTextContent("Claude has a question in tony-the-cat");
  say("a", { state: "working" });
  expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
});

it("good news goes by itself; bad news waits to be closed", async () => {
  vi.useFakeTimers();
  renderCorner();
  act(() => tell("good", "Copied"));
  expect(screen.getByRole("status")).toHaveTextContent("Copied");
  expect(mood()).toBe("done");
  act(() => void vi.advanceTimersByTime(4000));
  expect(screen.queryByText("Copied")).toBeNull();
  act(() => tell("bad", "VS Code could not open"));
  act(() => void vi.advanceTimersByTime(60_000));
  expect(screen.getByRole("alert")).toHaveTextContent("VS Code could not open");
  expect(mood()).toBe("wrong");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(mood()).toBe("calm");
});

const notice = () => screen.getByRole("alert");
const small = (text = "Disk full") => screen.queryByRole("button", { name: text });
const overPages = () => document.querySelector('[data-cockpit-overlay="true"]');
const raised = () => document.querySelector(".cat-corner[data-up]");
const dismiss = () => screen.queryByRole("button", { name: "Dismiss" });

it("without room, bad news is first small in the rail and covers nothing", () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  expect(notice()).toContainElement(small());
  expect(notice()).toHaveTextContent("Disk full");
  expect(overPages()).toBeNull();
  expect(raised()).toBeNull();
  expect(dismiss()).toBeNull();
  expect(mood()).toBe("wrong");
});

it("a click opens it wide above any page, with Dismiss", () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  fireEvent.click(small()!);
  expect(screen.getByRole("alert").closest('[data-cockpit-overlay="true"]')).not.toBeNull();
  expect(raised()).not.toBeNull();
  fireEvent.click(dismiss()!);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(overPages()).toBeNull();
});

it.each([
  ["a press outside it", () => fireEvent.pointerDown(document.body)],
  ["Escape", () => fireEvent.keyDown(document.body, { key: "Escape" })],
])("opened without room, it goes small again on %s", (_how, leave) => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  fireEvent.click(small()!);
  fireEvent.pointerDown(notice());
  fireEvent.keyDown(notice(), { key: "a" });
  expect(overPages()).not.toBeNull();
  leave();
  expect(overPages()).toBeNull();
  expect(small()).not.toBeNull();
  expect(mood()).toBe("wrong");
});

it("Escape that closes it reaches nothing else, and is left alone otherwise", () => {
  const behind = vi.fn();
  window.addEventListener("keydown", behind);
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(behind).toHaveBeenCalledTimes(1);
  fireEvent.click(small()!);
  expect(fireEvent.keyDown(document.body, { key: "Escape" })).toBe(false);
  expect(behind).toHaveBeenCalledTimes(1);
  window.removeEventListener("keydown", behind);
});

it("Escape closes a menu or dialog over the opened error first", () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  fireEvent.click(small()!);
  fireEvent.contextMenu(cat());
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  expect(overPages()).not.toBeNull();
});

it("a new error starts small again", () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  fireEvent.click(small()!);
  act(() => tell("bad", "No network"));
  expect(overPages()).toBeNull();
  expect(small("No network")).not.toBeNull();
});

it("opened by keyboard, the keys are on Dismiss", async () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  small()!.focus();
  await userEvent.keyboard("{Enter}");
  expect(dismiss()).toHaveFocus();
});

it("news is shown beside a question, never held back", () => {
  renderCorner();
  say("b", asks("Run the tests?"));
  act(() => tell("bad", "Disk full"));
  expect(bubble()).not.toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
  expect(mood()).toBe("needs-you");
  act(closeNews);
  act(() => tell("good", "Copied"));
  expect(screen.getByRole("status")).toHaveTextContent("Copied");
});

it("without room, news is shown while a question waits", () => {
  renderCorner({ room: false });
  say("b", asks("Run the tests?"));
  act(() => tell("good", "Copied"));
  expect(screen.getByRole("status")).toHaveTextContent("Copied");
  act(() => tell("bad", "Disk full"));
  fireEvent.click(screen.getByRole("button", { name: "Disk full" }));
  expect(screen.getByRole("alert").closest('[data-cockpit-overlay="true"]')).not.toBeNull();
  expect(bubble()).toBeNull();
});

it("an error in the open project worries him, elsewhere it does not", () => {
  renderCorner();
  act(() => noteEnded("b", 1));
  expect(mood()).toBe("calm");
  act(() => noteEnded("a", 1));
  expect(mood()).toBe("wrong");
});

it("leaves his corner while a scene shows him, but still speaks", () => {
  const { props, rerender } = renderCorner();
  rerender(
    <>
      <CatScene mood="calm" title="What should run?" />
      <CatCorner {...props} />
    </>
  );
  expect(document.querySelectorAll("[data-cat]")).toHaveLength(1);
  expect(document.querySelector("[data-cat-scene] [data-cat]")).not.toBeNull();
  say("b", asks("Run the tests?"));
  expect(document.querySelectorAll("[data-cat]")).toHaveLength(1);
  expect(bubble()).not.toBeNull();
});

const MINUTE = 60_000;
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const mouse = (clientX: number) => fireEvent.pointerMove(window, { clientX, clientY: 0 });

it("sleeps after 5 minutes without a key or the mouse, also while an agent works", () => {
  vi.useFakeTimers();
  renderCorner();
  say("b", { state: "working" });
  pass(4 * MINUTE);
  fireEvent.keyDown(document.body, { key: "a" });
  pass(4 * MINUTE);
  expect(mood()).toBe("working");
  mouse(500);
  pass(4 * MINUTE);
  expect(mood()).toBe("working");
  pass(MINUTE);
  expect(mood()).toBe("asleep");
});

it("counts the time in the background", () => {
  vi.useFakeTimers();
  const { rerender, props } = renderCorner();
  rerender(<CatCorner {...props} windowFocused={false} />);
  pass(5 * MINUTE);
  expect(mood()).toBe("asleep");
});

it("is woken by the mouse coming close, not by other moves or keys", () => {
  vi.useFakeTimers();
  renderCorner();
  pass(5 * MINUTE);
  mouse(121);
  fireEvent.keyDown(document.body, { key: "a" });
  expect(mood()).toBe("asleep");
  mouse(119);
  expect(mood()).toBe("calm");
  pass(5 * MINUTE);
  expect(mood()).toBe("asleep");
});

it("is woken by a question, and stays awake after it", () => {
  vi.useFakeTimers();
  renderCorner();
  pass(5 * MINUTE);
  say("b", asks("Run the tests?"));
  expect(mood()).toBe("needs-you");
  say("b", { state: "working" });
  expect(mood()).toBe("working");
});

it("is woken by news, and stays awake after it", () => {
  vi.useFakeTimers();
  renderCorner();
  pass(5 * MINUTE);
  act(() => tell("good", "Copied"));
  expect(mood()).toBe("done");
  pass(4000);
  expect(mood()).toBe("calm");
});

it("is awake while any session in any project works", () => {
  renderCorner();
  say("c", { state: "working" });
  expect(mood()).toBe("working");
  say("c", null);
  expect(mood()).toBe("calm");
});

it("does not doze off while a question waits, and starts counting when it is answered", () => {
  vi.useFakeTimers();
  renderCorner();
  say("b", asks("Run the tests?"));
  pass(5 * MINUTE);
  fireEvent.keyDown(document.body, { key: "y" });
  say("b", { state: "working" });
  expect(mood()).toBe("working");
  say("b", asks("And now?"));
  pass(6 * MINUTE);
  say("b", null);
  expect(mood()).toBe("calm");
  pass(4 * MINUTE);
  expect(mood()).toBe("calm");
  pass(MINUTE);
  expect(mood()).toBe("asleep");
});

it("does not doze off while bad news shows, and starts counting when it is dismissed", () => {
  vi.useFakeTimers();
  renderCorner();
  act(() => tell("bad", "Disk full"));
  pass(6 * MINUTE);
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(mood()).toBe("calm");
  pass(4 * MINUTE);
  expect(mood()).toBe("calm");
  pass(MINUTE);
  expect(mood()).toBe("asleep");
});

it("petting him neither goes to the question nor closes it", () => {
  const { props } = renderCorner();
  say("b", asks("Run the tests?"));
  fireEvent.click(cat());
  expect(props.onGo).not.toHaveBeenCalled();
  expect(bubble()).not.toBeNull();
});

it.each([
  ["a click", () => fireEvent.click(cat())],
  [
    "a treat",
    () => {
      fireEvent.contextMenu(cat());
      fireEvent.click(screen.getByRole("menuitem", { name: "Give a treat" }));
    },
  ],
])("wakes him with %s", (_how, wake) => {
  vi.useFakeTimers();
  renderCorner();
  act(() => void vi.advanceTimersByTime(5 * 60_000));
  expect(mood()).toBe("asleep");
  wake();
  expect(mood()).toBe("calm");
});

it("keeps an opened error open when clicking in the cat's menu, and returns focus on Escape", () => {
  renderCorner({ room: false });
  act(() => tell("bad", "Disk full"));
  const openBtn = screen.getByRole("button", { name: /Disk full/ });
  fireEvent.click(openBtn);
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();

  // Clicking inside the cat's portaled menu does not fold the opened error.
  fireEvent.contextMenu(cat());
  const menuItem = screen.getByRole("menuitem", { name: "Pet him" });
  fireEvent.pointerDown(menuItem);
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "Escape" }); // closes menu first
  expect(screen.queryByRole("menu")).toBeNull();
  expect(screen.getByRole("button", { name: "Dismiss" })).toBeInTheDocument();

  // Next Escape folds the error and returns focus to the Error button.
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  expect(screen.getByRole("button", { name: /Disk full/ })).toHaveFocus();
});
