/** How long a click is remembered. */
const WITHIN_MS = 2500;
/** This many in that time is too much. */
const TOO_MANY = 6;

/** What he says to a click at `now`, and which clicks to remember for the next. */
export function pet(
  earlier: readonly number[],
  now: number
): { clicks: number[]; answer: "Meow" | "Purr…" | "Enough." } {
  const clicks = [...earlier.filter((at) => now - at < WITHIN_MS), now];
  if (clicks.length >= TOO_MANY) return { clicks: [], answer: "Enough." };
  return { clicks, answer: clicks.length === 1 ? "Meow" : "Purr…" };
}
