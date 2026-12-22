const DRAG_THRESHOLD_PX = 4;

export interface DragSelectOptions {
  /** True while a plain drag must select text although the program tracks the mouse. */
  takesDrag: () => boolean;
  /** xterm selects despite mouse tracking while this key is held. */
  forceKey: "shiftKey" | "altKey";
  /** The mouse was released after a drag, a double click or a Shift+click. */
  onSelected: () => void;
  /** A plain click was handed to the program. */
  onClick: () => void;
}

function replay(ev: MouseEvent, target: EventTarget, change: MouseEventInit = {}) {
  target.dispatchEvent(
    new MouseEvent(ev.type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      detail: ev.detail,
      screenX: ev.screenX,
      screenY: ev.screenY,
      clientX: ev.clientX,
      clientY: ev.clientY,
      ctrlKey: ev.ctrlKey,
      altKey: ev.altKey,
      shiftKey: ev.shiftKey,
      metaKey: ev.metaKey,
      button: ev.button,
      buttons: ev.buttons,
      ...change,
    })
  );
}

/**
 * Lets the user select text by dragging in a program that tracks the mouse, without taking its
 * clicks away. A press is held back until it is clear which one it is: a drag starts xterm's own
 * selection from the press point, a release passes the click on.
 *
 * Right presses never reach the program, because they open the Pane's menu.
 *
 * `host` must contain xterm's element, so its handlers can be kept from seeing the held press.
 */
export function attachDragSelect(host: HTMLElement, options: DragSelectOptions): () => void {
  let held: MouseEvent | null = null;
  let origin: { x: number; y: number } | null = null;
  let selecting = false;
  let replaying = false;

  const send = (ev: MouseEvent, target: EventTarget, change?: MouseEventInit) => {
    replaying = true;
    try {
      replay(ev, target, change);
    } finally {
      replaying = false;
    }
  };

  const onDown = (ev: MouseEvent) => {
    if (replaying) return;
    if (ev.button === 2) {
      // Right-click opens our menu; a program that tracks the mouse must not act on it too.
      ev.stopPropagation();
      if (ev.target !== host) send(ev, host);
      return;
    }
    if (ev.button !== 0) return;
    origin = { x: ev.clientX, y: ev.clientY };
    selecting = ev.detail > 1 || ev.shiftKey;
    held = null;
    if (ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || !options.takesDrag()) return;
    held = ev;
    selecting = false;
    ev.preventDefault();
    ev.stopPropagation();
    // The Pane around the terminal still has to notice the press to take the keyboard.
    if (ev.target !== host) send(ev, host);
  };

  const onMove = (ev: MouseEvent) => {
    if (!origin) return;
    if (!(ev.buttons & 1)) {
      // The release happened outside the window.
      origin = held = null;
      return;
    }
    if (Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < DRAG_THRESHOLD_PX) return;
    selecting = true;
    if (!held) return;
    const press = held;
    held = null;
    if (press.target) send(press, press.target, { [options.forceKey]: true, detail: 1 });
  };

  const onUp = (ev: MouseEvent) => {
    if (ev.button !== 0 || !origin) return;
    const press = held;
    const selected = selecting;
    origin = held = null;
    selecting = false;
    if (press?.target) {
      options.onClick();
      send(press, press.target);
    }
    // xterm finishes the selection in its own mouseup handler, which runs after this one.
    if (selected) setTimeout(options.onSelected, 0);
  };

  host.addEventListener("mousedown", onDown, true);
  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", onUp, true);
  return () => {
    host.removeEventListener("mousedown", onDown, true);
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseup", onUp, true);
  };
}
