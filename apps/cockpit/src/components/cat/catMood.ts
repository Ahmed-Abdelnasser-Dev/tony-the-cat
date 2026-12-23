import type { News } from "../../lib/news";
import type { Mood } from "./Tony";

/** What he does, from what happens. The first that holds wins. */
export function catMood(now: {
  asks: boolean;
  news: News["kind"] | null;
  failedHere: boolean;
  asleep: boolean;
  working: boolean;
}): Mood {
  if (now.asks) return "needs-you";
  if (now.news) return NEWS_MOOD[now.news];
  if (now.failedHere) return "wrong";
  if (now.asleep) return "asleep";
  return now.working ? "working" : "calm";
}

const NEWS_MOOD: Record<News["kind"], Mood> = { good: "done", bad: "wrong", note: "looking" };
