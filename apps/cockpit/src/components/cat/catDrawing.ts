/** The parts of the drawing that are computed. */

const NUMBER = /-?[\d.]+/g;

/** A path on the way from one to another. Both must have the same count of numbers. */
export function blend(from: string, to: string, t: number): string {
  const ends = to.match(NUMBER)!.map(Number);
  let i = 0;
  return from.replace(NUMBER, (n) => String(+(+n + (ends[i++] - +n) * t).toFixed(2)));
}

const SEEN_PX = 330;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/**
 * How far the pupils move for a mouse this far from him, or null when he does not watch it.
 * In whole steps: every new look repaints the window, and a part of a step does not show.
 */
export function gazeAt(dx: number, dy: number): { x: number; y: number } | null {
  if (Math.hypot(dx, dy) >= SEEN_PX) return null;
  return { x: clamp(Math.round(dx / 45), -4, 4), y: clamp(Math.round(dy / 60), -1.5, 2.2) };
}

/** A pupil under the lid: its top stays, the rest follows. */
export function openPupil(x: number, y: number): string {
  return `M${x - 6.4} 47.5C${x - 6.6} ${54.5 + y} ${x - 3.8} ${58.2 + y} ${x} ${58.2 + y}C${x + 3.8} ${58.2 + y} ${x + 6.6} ${54.5 + y} ${x + 6.4} 47.5Z`;
}
