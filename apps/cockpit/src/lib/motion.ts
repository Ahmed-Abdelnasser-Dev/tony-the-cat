/** When the interface may move, and the pictures that move out after their element is gone. */
import { useSyncExternalStore } from "react";
import { animationsOn, onLookChange } from "./lookSettings";

const MODIFIERS = new Set(["Control", "Shift", "Alt", "AltGraph", "Meta", "Super", "OS"]);
/** Longer than --t-leave. */
const LEAVE_MS = 120;
/**
 * What would make a copy count as the real thing: a menu, a dialog, a pane.
 * Styles that go by role match `data-role` on a copy.
 */
const IDENTITY = ["aria-modal", "data-cockpit-overlay", "data-pane-id", "data-terminal-pane"];
const FIELDS = "input, textarea, select";

const listeners = new Set<() => void>();
let started = false;
let media: MediaQueryList | undefined;

export function isStill(): boolean {
  return !started || !animationsOn() || (media?.matches ?? false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update() {
  document.documentElement.toggleAttribute("data-still", started && isStill());
  for (const listener of [...listeners]) listener();
}

export function useStill(): boolean {
  return useSyncExternalStore(subscribe, isStill);
}

/** A key asked for what comes next, so it happens at once. */
export function noteKey() {
  document.documentElement.setAttribute("data-by-key", "");
}

export function movesNow(): boolean {
  return !isStill() && !document.documentElement.hasAttribute("data-by-key");
}

function parseCssMs(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (trimmed.endsWith("ms")) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }
  if (trimmed.endsWith("s")) {
    const n = Number.parseFloat(trimmed);
    return Number.isFinite(n) && n >= 0 ? n * 1000 : fallback;
  }
  return fallback;
}

/** Reads `--t-move` and `--ease` from the root styles for Web Animations API calls. */
export function moveTiming(): { duration: number; easing: string } {
  const style = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
  const duration = style ? parseCssMs(style.getPropertyValue("--t-move"), 200) : 200;
  const easing = style?.getPropertyValue("--ease").trim() || "cubic-bezier(0.22, 1, 0.36, 1)";
  return { duration, easing };
}

export function startMotion(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!MODIFIERS.has(e.key)) noteKey();
  };
  const onPointer = () => document.documentElement.removeAttribute("data-by-key");
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onPointer, true);
  media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  media?.addEventListener("change", update);
  const offLook = onLookChange(update);
  started = true;
  update();
  return () => {
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("pointerdown", onPointer, true);
    media?.removeEventListener("change", update);
    offLook();
    media = undefined;
    started = false;
    document.documentElement.removeAttribute("data-by-key");
    update();
  };
}

function strip(el: Element) {
  const role = el.getAttribute("role");
  if (role) {
    el.setAttribute("data-role", role);
    el.removeAttribute("role");
  }
  for (const name of IDENTITY) el.removeAttribute(name);
  // Inside a drawing, ids are what its clips and masks point to, and the original is about to go.
  if (!el.parentElement?.closest("svg")) el.removeAttribute("id");
  // A copied radio button would take the choice from one still on the page.
  if (el.matches("input")) el.removeAttribute("name");
}

/** A clone does not keep everything that is shown: the chosen option of a list, for one. */
function keepValues(from: Element, to: Element) {
  const copies = to.querySelectorAll<HTMLInputElement>(FIELDS);
  from.querySelectorAll<HTMLInputElement>(FIELDS).forEach((field, i) => {
    if (field.type !== "file") copies[i].value = field.value;
  });
}

/** Scroll positions can only be set on a copy that is in the page. */
function keepScroll(from: Element, to: Element) {
  const copies = [to, ...to.querySelectorAll("*")];
  [from, ...from.querySelectorAll("*")].forEach((el, i) => {
    if (el.scrollTop) copies[i].scrollTop = el.scrollTop;
    if (el.scrollLeft) copies[i].scrollLeft = el.scrollLeft;
  });
}

/**
 * Leaves a picture of `el` that moves out, for an element React is about to remove.
 * Call it while `el` is still in the page. Gives back the picture, if one was left.
 */
export function leaveCopy(
  el: HTMLElement,
  name: "gone" | "slide" | "fade",
  into: HTMLElement = document.body,
  content: "all" | "header" = "all"
): HTMLElement | undefined {
  if (!movesNow()) return;
  const at = el.getBoundingClientRect();
  const copy = el.cloneNode(content === "all") as HTMLElement;
  const header = content === "header" ? el.querySelector("[data-pane-header]") : null;
  if (header) copy.append(header.cloneNode(true));
  if (content === "all") keepValues(el, copy);
  for (const node of [copy, ...copy.querySelectorAll("*")]) strip(node);

  copy.classList.add("leaving", `leave-${name}`);
  copy.setAttribute("inert", "");
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    right: "auto",
    bottom: "auto",
    width: `${at.width}px`,
    height: `${at.height}px`,
    minWidth: "0",
    minHeight: "0",
    maxWidth: "none",
    maxHeight: "none",
    margin: "0",
    transform: "none",
    translate: "none",
    pointerEvents: "none",
  });
  into.append(copy);
  // Where 0, 0 is depends on `into` and what is around it, so it is measured.
  const zero = copy.getBoundingClientRect();
  copy.style.left = `${at.x - zero.x}px`;
  copy.style.top = `${at.y - zero.y}px`;
  if (content === "all") keepScroll(el, copy);
  setTimeout(() => copy.remove(), LEAVE_MS);
  return copy;
}
