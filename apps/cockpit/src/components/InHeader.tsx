import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The free place in the header of a session, for what belongs to its content: tabs, a Save button. */
export const HeaderPlace = createContext<HTMLElement | null>(null);

/** Draws in the header of its session, or in place when there is none. */
export function InHeader({ children }: { children: ReactNode }) {
  const place = useContext(HeaderPlace);
  return place ? createPortal(children, place) : <>{children}</>;
}
