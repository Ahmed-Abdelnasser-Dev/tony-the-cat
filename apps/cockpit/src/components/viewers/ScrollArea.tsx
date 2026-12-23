import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type RefObject,
} from "react";

/** The number of the keyboard's last request for this Pane, or 0 while it has none. */
export const ViewerFocus = createContext(0);

/** Gives `ref` the focus when the keyboard comes to this Pane and nothing in the viewer has it. */
export function useViewerFocus(ref: RefObject<HTMLElement | null>) {
  const request = useContext(ViewerFocus);
  useEffect(() => {
    const el = ref.current;
    if (!request || !el || el.closest(".viewer-shell")?.contains(document.activeElement)) return;
    el.focus({ preventScroll: true });
  }, [request, ref]);
}

/** The part of a viewer that scrolls: arrows, Page Up/Down, Home and End work once it has the focus. */
export function ScrollArea({ ref, className, ...rest }: ComponentProps<"div">) {
  const own = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => own.current!, []);
  useViewerFocus(own);
  return (
    <div
      {...rest}
      ref={own}
      tabIndex={0}
      role="region"
      aria-label="File preview"
      className={`viewer-scroll ${className}`}
    />
  );
}

/** Left and Right turn the page. */
export function pageKeys(turn: (step: -1 | 1) => void) {
  return (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    turn(e.key === "ArrowLeft" ? -1 : 1);
  };
}
