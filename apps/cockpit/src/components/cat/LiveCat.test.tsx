import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { meow, purr } from "../../lib/catSound";
import { setAnimations, setCat } from "../../lib/lookSettings";
import { startMotion } from "../../lib/motion";
import { openPupil } from "./catDrawing";
import { EYE_ASLEEP, EYE_SLOW, HEAD } from "./catPaths";
import { LiveCat, useActive } from "./LiveCat";
import type { Mood } from "./Tony";

vi.mock("../../lib/catSound", () => ({ meow: vi.fn(), purr: vi.fn() }));

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.clearAllMocks();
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
  setAnimations(true);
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

it("kneads for about 3 s when work begins, and not again within 20 s", () => {
  vi.mocked(Math.random).mockReturnValue(0.1);
  const { to } = cat("calm");
  to("working");
  expect(doing()).toBe("knead");
  wait(3000);
  expect(doing()).toBe("knead");
  wait(200);
  expect(doing()).not.toBe("knead");
  // He looks every 3.2 s; the last look before 20 s is at 19.2 s.
  wait(16100);
  expect(doing()).not.toBe("knead");
  wait(3100);
  expect(doing()).toBe("knead");
});

it("kneads again only on about one look in six", () => {
  vi.mocked(Math.random).mockReturnValue(0.2);
  const { to } = cat("calm");
  to("working");
  wait(22400);
  expect(doing()).not.toBe("knead");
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

it("redraws nothing while a move is too small to show", () => {
  cat("calm");
  move(HERE.x + 90, HERE.y + 60);
  wait(20);
  const written = vi.spyOn(Element.prototype, "setAttribute");
  move(HERE.x + 92, HERE.y + 62);
  wait(20);
  expect(written).not.toHaveBeenCalled();
  move(HERE.x + 135, HERE.y + 62);
  wait(20);
  expect(written).toHaveBeenCalled();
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

const button = (name = "Pet Tony") => screen.getByRole("button", { name });
const click = () => fireEvent.click(button());
const said = () => document.querySelector(".cat-puff")?.textContent ?? null;
const fish = () => document.querySelector(".cat-fish") !== null;
const shutEyes = () => document.querySelector(`path.cat-line[d="${EYE_ASLEEP}"]`) !== null;
const choose = (label: string) => fireEvent.click(screen.getByRole("menuitem", { name: label }));
function treat() {
  fireEvent.contextMenu(button());
  choose("Give a treat");
}

it("is a button with his name; the drawing and his words are not read", () => {
  cat("calm");
  expect(document.querySelector("svg.cat")).toHaveAttribute("aria-hidden", "true");
  click();
  expect(document.querySelector(".cat-puff")).toHaveAttribute("aria-hidden", "true");
  expect(button()).toHaveAttribute("data-cat-button");
  act(() => setCat("gray"));
  expect(button("Pet Asteroid Destroyer")).not.toBeNull();
  act(() => setCat("bw"));
  expect(button()).not.toBeNull();
});

it("leaves the focus where it is when pressed", () => {
  cat("calm");
  expect(fireEvent.mouseDown(button())).toBe(false);
});

it("meows, then purrs, and says so for 1.1 s", () => {
  cat("calm");
  click();
  expect([said(), doing(), slowEyes()]).toEqual(["Meow", "petted", true]);
  expect(meow).toHaveBeenCalledTimes(1);
  wait(900);
  expect(doing()).toBeNull();
  wait(200);
  expect(said()).toBeNull();
  click();
  expect(said()).toBe("Purr…");
  expect(purr).toHaveBeenCalledTimes(1);
});

it("has enough: ears flat, and clicks count for nothing for 1.4 s", () => {
  cat("calm");
  for (let i = 0; i < 6; i++) click();
  expect([said(), doing()]).toEqual(["Enough.", "cross"]);
  wait(200);
  expect(head()).toBe(HEAD.flat);
  vi.clearAllMocks();
  wait(1100);
  click();
  expect(doing()).toBe("cross");
  expect(meow).not.toHaveBeenCalled();
  expect(purr).not.toHaveBeenCalled();
  wait(100);
  expect(doing()).toBeNull();
  wait(200);
  expect(head()).toBe(HEAD.up);
  click();
  expect(said()).toBe("Meow");
});

it.each([
  ["a right-click", () => fireEvent.contextMenu(button())],
  ["the menu key", () => fireEvent.keyDown(button(), { key: "ContextMenu" })],
  ["Shift F10", () => fireEvent.keyDown(button(), { key: "F10", shiftKey: true })],
])("offers a treat and petting after %s", (_how, open) => {
  cat("calm");
  expect(open()).toBe(false);
  expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual(["Give a treat", "Pet him"]);
  choose("Pet him");
  expect(said()).toBe("Meow");
  expect(screen.queryByRole("menu")).toBeNull();
});

it("eats a treat: the fish falls, he eats and ignores clicks, then purrs", () => {
  cat("calm");
  treat();
  expect([fish(), doing()]).toEqual([true, "reach"]);
  wait(510);
  expect(fish()).toBe(true);
  wait(10);
  expect([fish(), doing(), shutEyes()]).toEqual([false, "eat", true]);
  click();
  expect([doing(), said()]).toEqual(["eat", null]);
  wait(1290);
  expect(doing()).toBe("eat");
  expect(purr).not.toHaveBeenCalled();
  wait(10);
  expect([doing(), said()]).toEqual(["petted", "Purr…"]);
  expect(purr).toHaveBeenCalledTimes(1);
  wait(900);
  expect(doing()).toBeNull();
});

it("then shows the mood he has now: a change waits, and its hop is not made up for", () => {
  const { to } = cat("wrong");
  treat();
  wait(600);
  to("done");
  expect(doing()).toBe("eat");
  to("asleep");
  expect(doing()).toBe("eat");
  to("calm");
  wait(3000);
  expect(doing()).toBeNull();
  wait(200);
  expect(head()).toBe(HEAD.up);
  expect(slowEyes()).toBe(false);
});

it.each([true, false])("stops eating at once for a question (window in front: %s)", (front) => {
  const { to } = cat("calm");
  treat();
  wait(600);
  to("needs-you", front);
  expect(shutEyes()).toBe(false);
  expect(doing()).toBe("hop");
  expect(document.querySelector('[data-eyes="green"]')).not.toBeNull();
  wait(5000);
  expect(purr).not.toHaveBeenCalled();
  expect(said()).toBeNull();
});

it("can be petted and fed with Animations off: poses and words, no movement", () => {
  setAnimations(false);
  const { to } = cat("calm");
  const frames = vi.spyOn(window, "requestAnimationFrame");
  for (let i = 0; i < 6; i++) click();
  expect([said(), head()]).toEqual(["Enough.", HEAD.flat]);
  wait(1400);
  expect(head()).toBe(HEAD.up);
  treat();
  to("working");
  wait(520);
  expect([doing(), shutEyes()]).toEqual(["eat", true]);
  wait(1300);
  expect(said()).toBe("Purr…");
  expect(frames).not.toHaveBeenCalled();
});

it("finishes what the user started when the window goes to the back, and then nothing runs", () => {
  const { to } = cat("calm");
  treat();
  to("calm", false);
  wait(520);
  expect(doing()).toBe("eat");
  wait(5000);
  expect(doing()).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  ["a right-click", () => fireEvent.contextMenu(button(), { clientX: 40, clientY: 520 })],
  ["the menu key", () => fireEvent.keyDown(button(), { key: "ContextMenu" })],
])("opens his menu above him and his words after %s", (_how, open) => {
  vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
    if (this.matches(".cat-puff")) return new DOMRect(20, 470, 50, 22);
    if (this.matches("[role=menu]")) return new DOMRect(0, 0, 240, 80);
    return new DOMRect(8, 500, 76, 36);
  });
  cat("calm");
  open();
  const menu = () => screen.getByRole("menu");
  expect([menu().style.left, menu().style.top]).toEqual(["8px", "414px"]);
  click();
  // A click on him is a click outside it.
  expect(screen.queryByRole("menu")).toBeNull();
  open();
  expect([menu().style.left, menu().style.top]).toEqual(["8px", "384px"]);
});

it("describes the cat's mood for screen readers when not calm", () => {
  const { to } = cat("calm");
  expect(button()).not.toHaveAttribute("aria-describedby");
  to("asleep");
  expect(button()).toHaveAccessibleDescription("Tony, asleep");
  to("working");
  expect(button()).toHaveAccessibleDescription("Tony, awake");
  to("wrong");
  expect(button()).toHaveAccessibleDescription("Tony, something went wrong");
});

it("moves an open cat menu up when he finishes eating and says Purr", async () => {
  vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
    if (this.matches(".cat-puff")) return new DOMRect(20, 470, 50, 22);
    if (this.matches("[role=menu]")) return new DOMRect(0, 0, 240, 80);
    return new DOMRect(8, 500, 76, 36);
  });
  cat("calm");
  treat();
  wait(520);
  expect(doing()).toBe("eat");
  fireEvent.contextMenu(button(), { clientX: 40, clientY: 520 });
  const menu = () => screen.getByRole("menu");
  expect(menu().style.top).toBe("414px");
  wait(1300);
  expect(said()).toBe("Purr…");
  await act(async () => {
    await Promise.resolve();
  });
  expect(menu().style.top).toBe("384px");
});
