import { useCallback, useEffect, useRef, useState } from "react";
import { listFits, setListOpen, useListOpen } from "../../lib/lookSettings";
import type { LayoutNode } from "../../types";

/** How many panes are side by side in the widest row. */
export function columnsOf(tree: LayoutNode | null): number {
  if (!tree || tree.type === "leaf") return 1;
  const [a, b] = [columnsOf(tree.first), columnsOf(tree.second)];
  return tree.axis === "col" ? a + b : Math.max(a, b);
}

/**
 * Whether the sessions list is shown, and the button that changes it.
 * It hides by itself when a project opens or the window is resized and the panes would get too
 * narrow. That never changes what the user chose, and opening it by hand wins until then.
 */
export function useSessionsList(projectId: string | null, columns: number): [boolean, () => void] {
  const wanted = useListOpen();
  const [fitted, setFitted] = useState({ projectId, fits: listFits(window.innerWidth, columns) });
  const columnsRef = useRef(columns);
  columnsRef.current = columns;

  let { fits } = fitted;
  if (fitted.projectId !== projectId) {
    fits = listFits(window.innerWidth, columns);
    setFitted({ projectId, fits });
  }

  useEffect(() => {
    const onResize = () => {
      const next = listFits(window.innerWidth, columnsRef.current);
      setFitted((f) => (f.fits === next ? f : { ...f, fits: next }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const shown = wanted && fits;
  const toggle = useCallback(() => {
    setListOpen(!shown);
    if (!shown) setFitted((f) => ({ ...f, fits: true }));
  }, [shown]);
  return [shown, toggle];
}
