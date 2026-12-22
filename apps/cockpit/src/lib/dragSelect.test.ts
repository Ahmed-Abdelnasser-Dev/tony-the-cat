import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachDragSelect } from "./dragSelect";

let host: HTMLElement;
let screen: HTMLElement;
let detach: () => void;
let takesDrag = true;
const program = vi.fn();
const pane = vi.fn();
const onSelected = vi.fn();
const onClick = vi.fn();

const fire = (type: string, target: EventTarget, init: MouseEventInit = {}) =>
  target.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, buttons: 1, ...init })
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  takesDrag = true;
  document.body.innerHTML = "<main><div><p></p></div></main>";
  host = document.querySelector("div")!;
  screen = document.querySelector("p")!;
  screen.addEventListener("mousedown", (e) => program(e.shiftKey, e.clientX));
  document.querySelector("main")!.addEventListener("mousedown", pane);
  detach = attachDragSelect(host, {
    takesDrag: () => takesDrag,
    forceKey: "shiftKey",
    onSelected,
    onClick,
  });
});
afterEach(() => {
  detach();
  vi.useRealTimers();
});

it("turns a drag into a selection that starts where the mouse was pressed", () => {
  fire("mousedown", screen, { clientX: 10 });
  expect(program).not.toHaveBeenCalled();
  expect(pane).toHaveBeenCalledTimes(1);
  fire("mousemove", document, { clientX: 12 });
  expect(program).not.toHaveBeenCalled();
  fire("mousemove", document, { clientX: 30 });
  expect(program.mock.calls).toEqual([[true, 10]]);
  fire("mouseup", document, { clientX: 60, buttons: 0 });
  vi.runAllTimers();
  expect(onSelected).toHaveBeenCalledTimes(1);
  expect(onClick).not.toHaveBeenCalled();
});

it("passes a click on to the program, before the release", () => {
  const order: string[] = [];
  screen.addEventListener("mousedown", () => order.push("down"));
  document.addEventListener("mouseup", () => order.push("up"), { once: true });
  fire("mousedown", screen, { clientX: 10 });
  fire("mouseup", screen, { clientX: 11, buttons: 0 });
  vi.runAllTimers();
  expect(program.mock.calls).toEqual([[false, 10]]);
  expect(order).toEqual(["down", "up"]);
  expect(onSelected).not.toHaveBeenCalled();
});

it("leaves the drag to the program when it owns it, and still reports xterm's own selections", () => {
  takesDrag = false;
  fire("mousedown", screen, { clientX: 10 });
  expect(program).toHaveBeenCalledTimes(1);
  fire("mousemove", document, { clientX: 30 });
  fire("mouseup", document, { clientX: 30, buttons: 0 });
  vi.runAllTimers();
  expect(program).toHaveBeenCalledTimes(1);
  expect(onSelected).toHaveBeenCalledTimes(1);
});

it("does not report a plain click as a selection", () => {
  takesDrag = false;
  fire("mousedown", screen);
  fire("mouseup", document, { buttons: 0 });
  vi.runAllTimers();
  expect(onSelected).not.toHaveBeenCalled();
});

it("keeps right presses from the program but not from the Pane", () => {
  fire("mousedown", screen, { button: 2, buttons: 2 });
  expect(program).not.toHaveBeenCalled();
  expect(pane).toHaveBeenCalledTimes(1);
});

it("forgets a press that was released outside the window", () => {
  fire("mousedown", screen, { clientX: 10 });
  fire("mousemove", document, { clientX: 90, buttons: 0 });
  fire("mousemove", document, { clientX: 95 });
  expect(program).not.toHaveBeenCalled();
});
