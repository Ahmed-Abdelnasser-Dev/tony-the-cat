import { useLayoutEffect, useRef, type RefObject } from "react";
import { leaveCopy } from "../../lib/motion";

/** Leaves a picture of the element moving out when React removes it. */
export function useLeaveCopy(ref: RefObject<HTMLElement | null>) {
  const copy = useRef<HTMLElement | undefined>(undefined);
  useLayoutEffect(() => {
    // Strict mode runs effects twice while developing: the element stayed, so its picture goes.
    copy.current?.remove();
    const el = ref.current!;
    return () => {
      copy.current = leaveCopy(el, "gone");
    };
  }, [ref]);
}
