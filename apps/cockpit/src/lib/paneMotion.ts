/** How a pane shows that its box changed. It is already in the new one: see CockpitCanvas. */
import type { PaneRect } from "../layout";

/** The corners of `.pane`. */
const ROUND = "round 12px";

/** The frames that lead from `from` into `to`, or null when the change is shown at once. */
export function paneMove(from: PaneRect, to: PaneRect): Keyframe[] | null {
  const x = Math.max(from.x, to.x);
  const y = Math.max(from.y, to.y);
  const right = Math.min(from.x + from.width, to.x + to.width);
  const bottom = Math.min(from.y + from.height, to.y + to.height);
  if (right <= x || bottom <= y) return [{ opacity: 0.4 }, { opacity: 1 }];
  // What it keeps is all of the new box: it did not grow anywhere.
  if (x === to.x && y === to.y && right === to.x + to.width && bottom === to.y + to.height) return null;
  const sides = [y - to.y, to.x + to.width - right, to.y + to.height - bottom, x - to.x];
  return [
    { clipPath: `inset(${sides.map((side) => `${side}px`).join(" ")} ${ROUND})` },
    { clipPath: `inset(0px ${ROUND})` },
  ];
}
