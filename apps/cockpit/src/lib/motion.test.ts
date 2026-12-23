import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOverlayOpen } from "./keyboardOwner";
import { setAnimations } from "./lookSettings";
import { isStill, leaveCopy, movesNow, noteKey, startMotion, useStill } from "./motion";

const root = document.documentElement;
const byKey = () => root.hasAttribute("data-by-key");
const still = () => root.hasAttribute("data-still");

/** A `prefers-reduced-motion` the test can switch. */
function fakeMedia() {
  const listeners = new Set<() => void>();
  const media = {
    matches: false,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal("matchMedia", () => media);
  return {
    listeners,
    reduce(on: boolean) {
      media.matches = on;
      for (const fn of listeners) fn();
    },
  };
}

let stop: (() => void) | undefined;
const start = () => (stop = startMotion());

afterEach(() => {
  stop?.();
  stop = undefined;
  act(() => setAnimations(true));
  root.removeAttribute("data-by-key");
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("how a thing was asked for", () => {
  it("a key sets data-by-key, a lone modifier does not, a pointer press clears it", () => {
    start();
    for (const key of ["Control", "Shift", "Alt", "Meta", "AltGraph"]) fireEvent.keyDown(window, { key });
    expect(byKey()).toBe(false);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(byKey()).toBe(true);
    fireEvent.pointerDown(window);
    expect(byKey()).toBe(false);
  });

  it("a handler that stops the event does not hide it", () => {
    start();
    const el = document.body.appendChild(document.createElement("div"));
    el.addEventListener("keydown", (e) => e.stopPropagation());
    el.addEventListener("pointerdown", (e) => e.stopPropagation());
    fireEvent.keyDown(el, { key: "a" });
    expect(byKey()).toBe(true);
    fireEvent.pointerDown(el);
    expect(byKey()).toBe(false);
  });

  it("noteKey counts a key that did not come through the window", () => {
    start();
    noteKey();
    expect(byKey()).toBe(true);
    expect(movesNow()).toBe(false);
  });
});

describe("still", () => {
  it("is still until started", () => {
    expect(isStill()).toBe(true);
    expect(movesNow()).toBe(false);
  });

  it("follows the setting and the system, live", () => {
    const media = fakeMedia();
    const hook = renderHook(() => useStill());
    expect(hook.result.current).toBe(true);
    act(() => void start());
    expect([hook.result.current, still(), movesNow()]).toEqual([false, false, true]);
    act(() => setAnimations(false));
    expect([hook.result.current, still(), movesNow()]).toEqual([true, true, false]);
    act(() => setAnimations(true));
    act(() => media.reduce(true));
    expect([hook.result.current, still()]).toEqual([true, true]);
    act(() => media.reduce(false));
    expect([hook.result.current, still()]).toEqual([false, false]);
  });

  it("moves where matchMedia is missing", () => {
    start();
    expect(isStill()).toBe(false);
  });

  it("the returned function removes everything", () => {
    const media = fakeMedia();
    act(() => setAnimations(false));
    start();
    noteKey();
    stop!();
    expect([byKey(), still(), media.listeners.size, isStill()]).toEqual([false, false, 0, true]);
    fireEvent.keyDown(window, { key: "a" });
    act(() => setAnimations(true));
    act(() => setAnimations(false));
    expect([byKey(), still()]).toEqual([false, false]);
  });
});

describe("leaveCopy", () => {
  const box = (x: number, y: number, width: number, height: number) =>
    ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect;

  /** jsdom lays nothing out: the original is at `at`, a copy at its style beside `origin`. */
  function layout(original: Element, at: DOMRect, origin = { x: 0, y: 0 }) {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this === original) return at;
      const s = (this as HTMLElement).style;
      return box(origin.x + parseFloat(s.left || "0"), origin.y + parseFloat(s.top || "0"), at.width, at.height);
    });
  }

  function menu() {
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = `
      <div data-pane-header="true" id="h"><b>Title</b></div>
      <div role="menu" data-cockpit-overlay="true" aria-modal="true" data-pane-id="p" data-terminal-pane="true">
        <input value="first"><textarea></textarea><select><option>a</option><option>b</option></select>
      </div>`;
    el.id = "menu";
    el.className = "box";
    el.setAttribute("role", "menu");
    el.setAttribute("data-pane-id", "p");
    return el;
  }

  const copy = () => document.querySelector<HTMLElement>(".leaving");

  it("does nothing unless things move", () => {
    const el = menu();
    leaveCopy(el, "gone");
    start();
    noteKey();
    leaveCopy(el, "gone");
    expect(copy()).toBeNull();
  });

  it("is only a picture, exactly over the original", () => {
    start();
    const el = menu();
    el.querySelector("input")!.value = "typed";
    el.querySelector("textarea")!.value = "written";
    el.querySelector("select")!.value = "b";
    layout(el, box(40, 50, 200, 120));
    leaveCopy(el, "gone");
    el.remove();
    const made = copy()!;
    expect(made.parentElement).toBe(document.body);
    expect(made).toHaveClass("box", "leaving", "leave-gone");
    expect(made).toHaveAttribute("inert");
    expect(made).toHaveAttribute("aria-hidden", "true");
    expect(made.style.pointerEvents).toBe("none");
    expect([made.style.left, made.style.top, made.style.width, made.style.height]).toEqual([
      "40px",
      "50px",
      "200px",
      "120px",
    ]);
    const banned = "[id], [role], [aria-modal], [data-cockpit-overlay], [data-pane-id], [data-terminal-pane]";
    expect(made.matches(banned)).toBe(false);
    expect(made.querySelector(banned)).toBeNull();
    expect(isOverlayOpen()).toBe(false);
    expect(made.querySelector("input")!.value).toBe("typed");
    expect(made.querySelector("textarea")!.value).toBe("written");
    expect(made.querySelector("select")!.value).toBe("b");
  });

  it("lies over the original inside a positioned or scrolled parent", () => {
    start();
    const into = document.body.appendChild(document.createElement("div"));
    const el = menu();
    layout(el, box(40, 50, 200, 120), { x: 30, y: -100 });
    leaveCopy(el, "slide", into);
    const made = copy()!;
    expect(made.parentElement).toBe(into);
    expect(made).toHaveClass("leave-slide");
    expect(made.getBoundingClientRect()).toMatchObject({ x: 40, y: 50 });
  });

  it("does not take the radio choice from the page", () => {
    start();
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = `<input type="radio" name="n" checked>`;
    leaveCopy(el, "gone");
    expect(el.querySelector("input")!.checked).toBe(true);
  });

  it("keeps the ids inside an svg, so that its clips and masks still work", () => {
    start();
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = `<span id="out"></span><svg id="pic"><clipPath id="clip"></clipPath><g><mask id="mask"></mask></g></svg>`;
    leaveCopy(el, "gone");
    expect([...copy()!.querySelectorAll("[id]")].map((n) => n.id)).toEqual(["clip", "mask"]);
  });

  it("is scrolled as the original, the box itself and what is in it", () => {
    start();
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = `<div></div>`;
    el.scrollTop = 40;
    el.scrollLeft = 5;
    el.firstElementChild!.scrollTop = 7;
    leaveCopy(el, "gone");
    const made = copy()!;
    expect([made.scrollTop, made.scrollLeft, made.firstElementChild!.scrollTop]).toEqual([40, 5, 7]);
  });

  it("is gone after 120 ms", () => {
    vi.useFakeTimers();
    start();
    leaveCopy(menu(), "fade");
    vi.advanceTimersByTime(119);
    expect(copy()).toHaveClass("leave-fade");
    vi.advanceTimersByTime(1);
    expect(copy()).toBeNull();
  });

  it('"header" copies only the box and its header', () => {
    start();
    leaveCopy(menu(), "fade", document.body, "header");
    const made = copy()!;
    expect(made).toHaveClass("box");
    expect(made.children).toHaveLength(1);
    expect(made.firstElementChild).toHaveAttribute("data-pane-header", "true");
    expect(made.textContent).toBe("Title");
    expect(made.firstElementChild).not.toHaveAttribute("id");
  });
});
