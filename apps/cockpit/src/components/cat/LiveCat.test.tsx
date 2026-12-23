import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setCat } from "../../lib/lookSettings";
import { startMotion } from "../../lib/motion";
import { openPupil } from "./catDrawing";
import { EYE_SLOW, HEAD } from "./catPaths";
import { LiveCat, useActive } from "./LiveCat";
import type { Mood } from "./Tony";

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  setCat("brown");
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 76, 40));
  stop = startMotion();
});
afterEach(() => {
  stop?.();
  stop = undefined;
  setCat("brown");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
function cat(mood: Mood, active = true) {
  const view = render(<LiveCat mood={mood} width={76} active={active} />);
  const to = (next: Mood, on = active) => view.rerender(<LiveCat mood={next} width={76} active={on} />);
  return { ...view, to };
}
const wrapper = () => document.querySelector<HTMLElement>(".cat-live")!;
const doing = () => wrapper().getAttribute("data-act");
const slowEyes = () => document.querySelector(`path.cat-line[d="${EYE_SLOW}"]`) !== null;
const head = () => document.querySelector("[data-part=head]")!.getAttribute("d");
const pupils = () => [...document.querySelectorAll("[data-part=pupil]")].map((el) => el.getAttribute("d"));
const move = (clientX: number, clientY: number) => fireEvent.pointerMove(window, { clientX, clientY });
/** The middle of the mocked box. */
const HERE = { x: 38, y: 20 };

it("looks for something to do every 3.2 s: a blink of 130 ms", () => {
  vi.mocked(Math.random).mockReturnValue(0.1);
  cat("calm");
  wait(3100);
  expect(slowEyes()).toBe(false);
  wait(100);
  expect(slowEyes()).toBe(true);
  wait(120);
  expect(slowEyes()).toBe(true);
  wait(20);
  expect(slowEyes()).toBe(false);
});

it("or a flick of the ears, half way down and back", () => {
  vi.mocked(Math.random).mockReturnValue(0.7);
  cat("calm");
  wait(3200);
  expect(head()).toBe(HEAD.up);
  wait(100);
  expect(head()).not.toBe(HEAD.up);
  expect(head()).not.toBe(HEAD.flat);
  wait(400);
  expect(head()).toBe(HEAD.up);
});

it("moves his ears down when something goes wrong", () => {
  const { to } = cat("calm");
  to("wrong");
  expect(head()).toBe(HEAD.up);
  wait(80);
  expect(head()).not.toBe(HEAD.up);
  expect(head()).not.toBe(HEAD.flat);
  wait(120);
  expect(head()).toBe(HEAD.flat);
});

it("kneads for about 3 s when work begins, and not again within 10 s", () => {
  vi.mocked(Math.random).mockReturnValue(0.1);
  const { to } = cat("calm");
  to("working");
  expect(doing()).toBe("knead");
  wait(3000);
  expect(doing()).toBe("knead");
  wait(200);
  expect(doing()).not.toBe("knead");
  // Looking again at 6.4 s and 9.6 s.
  wait(3300);
  expect(doing()).not.toBe("knead");
  wait(3200);
  expect(doing()).not.toBe("knead");
  wait(3100);
  expect(doing()).toBe("knead");
});

it("stops kneading when the work ends", () => {
  const { to } = cat("calm");
  to("working");
  to("calm");
  expect(doing()).toBeNull();
});

it("hops and blinks slowly when something is done", () => {
  const { to } = cat("calm");
  to("done");
  expect(doing()).toBe("hop");
  expect(slowEyes()).toBe(true);
  move(HERE.x + 90, HERE.y);
  wait(800);
  expect(slowEyes()).toBe(true);
  wait(150);
  expect(doing()).toBeNull();
  // The mouse is near, so without the act he watches it.
  expect(slowEyes()).toBe(false);
});

it("hops once when an agent asks", () => {
  const { to } = cat("calm");
  to("needs-you");
  expect(doing()).toBe("hop");
  wait(420);
  expect(doing()).toBeNull();
  to("needs-you");
  wait(10_000);
  expect(doing()).toBeNull();
});

it("hops when he wakes", () => {
  const { to } = cat("asleep");
  to("calm");
  expect(doing()).toBe("hop");
});

it("follows the mouse, at most once a frame", () => {
  cat("calm");
  const frames = vi.spyOn(window, "requestAnimationFrame");
  move(HERE.x + 45, HERE.y);
  move(HERE.x + 60, HERE.y);
  move(HERE.x + 90, HERE.y + 60);
  expect(frames).toHaveBeenCalledTimes(1);
  wait(20);
  expect(pupils()).toEqual([openPupil(51.3, 1), openPupil(87.7, 1)]);
  move(HERE.x - 45, HERE.y);
  wait(20);
  expect(pupils()).toEqual([openPupil(48.3, 0), openPupil(84.7, 0)]);
});

it("turns the wide eyes only sideways", () => {
  cat("needs-you");
  move(HERE.x + 90, HERE.y + 60);
  wait(20);
  expect(document.querySelector<SVGElement>("[data-part=gaze]")!.style.transform).toBe("translate(1.2px)");
});

it("does not watch a mouse 330 px away", () => {
  cat("calm");
  const before = document.body.innerHTML;
  move(HERE.x + 400, HERE.y);
  wait(20);
  expect(document.body.innerHTML).toBe(before);
  move(HERE.x + 90, HERE.y);
  wait(20);
  move(HERE.x + 400, HERE.y);
  wait(20);
  expect(document.body.innerHTML).toBe(before);
});

it.each(["needs-you", "done", "working", "calm"] as const)("in the background: %s, and nothing runs", (mood) => {
  vi.mocked(Math.random).mockReturnValue(0.1);
  const { to } = cat("calm");
  move(HERE.x + 90, HERE.y);
  wait(3210);
  move(HERE.x + 60, HERE.y);
  to(mood, false);
  // A question or news still gets its hop; after it, all is quiet.
  if (mood === "needs-you" || mood === "done") wait(900);
  expect(vi.getTimerCount()).toBe(0);
  expect(doing()).toBeNull();
  const frames = vi.spyOn(window, "requestAnimationFrame");
  move(HERE.x + 90, HERE.y);
  expect(frames).not.toHaveBeenCalled();
  expect(document.querySelector("[data-mood]")).toHaveAttribute("data-mood", mood);
  if (mood === "needs-you") expect(document.querySelector('[data-eyes="green"]')).not.toBeNull();
  if (mood === "done") expect(slowEyes()).toBe(true);
});

it("when still, changes pose with no timer", () => {
  stop?.();
  stop = undefined;
  const { to } = cat("calm");
  for (const mood of ["working", "needs-you", "done", "wrong"] as const) {
    to(mood);
    expect(doing()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  }
  expect(head()).toBe(HEAD.flat);
});

it.each([
  ["needs-you", 420],
  ["done", 900],
] as const)("in a window that is only behind, %s still gets its hop, then quiet", (mood, ms) => {
  const { to } = cat("calm", false);
  const listen = vi.spyOn(window, "addEventListener");
  const frames = vi.spyOn(window, "requestAnimationFrame");
  to(mood);
  expect(doing()).toBe("hop");
  wait(ms);
  expect(doing()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  expect(frames).not.toHaveBeenCalled();
  expect(listen).not.toHaveBeenCalledWith("pointermove", expect.anything(), expect.anything());
});

it.each(["needs-you", "done"] as const)("with the page hidden, %s is only a pose", (mood) => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  const { to } = cat("calm", false);
  to(mood);
  expect(doing()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["needs-you", "done"] as const)("with animations off, %s behind is only a pose", (mood) => {
  stop?.();
  stop = undefined;
  const { to } = cat("calm", false);
  to(mood);
  expect(doing()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it("knows from the start whether the window is in front", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const behind = renderHook(() => useActive());
  expect(behind.result.current).toBe(false);
  act(() => void window.dispatchEvent(new Event("focus")));
  expect(behind.result.current).toBe(true);
  focus.mockReturnValue(true);
  expect(renderHook(() => useActive()).result.current).toBe(true);
});
