import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const DELAY_MS = 350;
const GAP = 6;

interface Tip {
  target: Element;
  text: string;
  shortcut: string | null;
}

function overlaps(a: { x: number; y: number; w: number; h: number }, b: DOMRect): boolean {
  return a.x < b.right && a.x + a.w > b.left && a.y < b.bottom && a.y + a.h > b.top;
}

/** A free place next to the target, or null. Browser pages are drawn above everything here. */
function findPlace(target: Element, w: number, h: number): { x: number; y: number } | null {
  const t = target.getBoundingClientRect();
  const pages = [...document.querySelectorAll("[data-browser-page]")].map((p) =>
    p.getBoundingClientRect()
  );
  const middleX = Math.max(GAP, Math.min(t.left + t.width / 2 - w / 2, innerWidth - w - GAP));
  const middleY = t.top + t.height / 2 - h / 2;
  const places = [
    { x: middleX, y: t.bottom + GAP },
    { x: middleX, y: t.top - h - GAP },
    { x: t.right + GAP, y: middleY },
    { x: t.left - w - GAP, y: middleY },
  ];
  const free = ({ x, y }: { x: number; y: number }) =>
    x >= 0 &&
    y >= 0 &&
    x + w <= innerWidth &&
    y + h <= innerHeight &&
    !pages.some((p) => overlaps({ x, y, w, h }, p));
  return places.find(free) ?? null;
}

/** Shows the tooltip of every element with `data-tip`. The app has one of these. */
export function TooltipHost() {
  const [tip, setTip] = useState<Tip | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      current = null;
      setTip(null);
    };
    const show = (target: Element | null) => {
      if (target === current) return;
      hide();
      const text = target?.getAttribute("data-tip");
      if (!target || !text) return;
      current = target;
      timer = setTimeout(() => {
        if (target.isConnected) {
          setTip({ target, text, shortcut: target.getAttribute("data-tip-key") });
        }
      }, DELAY_MS);
    };
    const find = (e: Event) => (e.target instanceof Element ? e.target.closest("[data-tip]") : null);
    const onOver = (e: Event) => show(find(e));
    const onOut = (e: PointerEvent) => {
      if (!(e.relatedTarget instanceof Node && current?.contains(e.relatedTarget))) hide();
    };
    const onFocus = (e: Event) => {
      const target = find(e);
      if (target?.matches(":focus-visible")) show(target);
    };
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", hide);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
    };
  }, []);

  useLayoutEffect(() => {
    const size = box.current?.getBoundingClientRect();
    if (!tip || !size) return;
    const place = findPlace(tip.target, size.width, size.height);
    if (place) setPos(place);
    else setTip(null);
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div ref={box} role="tooltip" className="ui-tooltip" style={{ left: pos?.x ?? 0, top: pos?.y ?? 0 }}>
      <span>{tip.text}</span>
      {tip.shortcut && <kbd className="ui-kbd">{tip.shortcut}</kbd>}
    </div>,
    document.body
  );
}
