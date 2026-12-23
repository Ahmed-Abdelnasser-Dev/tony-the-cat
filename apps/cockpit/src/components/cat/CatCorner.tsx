import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { TriangleAlert, X } from "lucide-react";
import { markFor, noteSeen, useQuestions, useSessionMarks } from "../../lib/agentStatus";
import { useCatInCorner } from "../../lib/catPlace";
import { closeNews, useNews, type News } from "../../lib/news";
import type { DesktopWorkspace } from "../../types";
import { AGENT_BRAND } from "../BrandIcons";
import { IconButton } from "../ui";
import { catMood } from "./catMood";
import { LiveCat, useActive } from "./LiveCat";

interface Front {
  windowFocused: boolean;
  visiblePaneIds: readonly string[];
}

/** Whether the user is looking at this session. */
export function isInFront(paneId: string, { windowFocused, visiblePaneIds }: Front): boolean {
  return windowFocused && visiblePaneIds.includes(paneId);
}

export interface CatCornerProps extends Front {
  workspaces: DesktopWorkspace[];
  activeWorkspaceId: string | null;
  /** Whether a bubble fits beside the projects without lying over a session. */
  room: boolean;
  onGo: (workspaceId: string, paneId: string) => void;
}

const SLEEP_MS = 5 * 60_000;
const WAKE_PX = 120;
const ACTIVITY = ["keydown", "pointermove", "pointerdown", "wheel"] as const;

/**
 * Whether he has dozed off: no key or mouse in Tony for a while.
 * A question, news or the mouse coming close to `box` wakes him.
 * He stays awake while a question or news shows, and the while starts again when it ends.
 */
function useSleep(
  questions: readonly unknown[],
  news: News | null,
  box: RefObject<HTMLElement | null>
): [asleep: boolean, wake: () => void] {
  const [asleep, setAsleep] = useState(false);
  const last = useRef(Date.now());

  useEffect(() => {
    const note = () => {
      last.current = Date.now();
    };
    const how = { capture: true, passive: true };
    for (const kind of ACTIVITY) window.addEventListener(kind, note, how);
    return () => {
      for (const kind of ACTIVITY) window.removeEventListener(kind, note, how);
    };
  }, []);

  const wake = useCallback(() => {
    last.current = Date.now();
    setAsleep(false);
  }, []);

  const called = questions.length > 0 || news !== null;
  useEffect(() => {
    if (!called) return;
    setAsleep(false);
    return () => {
      last.current = Date.now();
    };
  }, [called]);

  useEffect(() => {
    if (called) return;
    if (asleep) {
      const onMove = (e: PointerEvent) => {
        const at = box.current?.getBoundingClientRect();
        if (!at || Math.hypot(e.clientX - at.x - at.width / 2, e.clientY - at.y - at.height / 2) >= WAKE_PX) return;
        wake();
      };
      window.addEventListener("pointermove", onMove, { passive: true });
      return () => window.removeEventListener("pointermove", onMove);
    }
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const left = last.current + SLEEP_MS - Date.now();
      if (left <= 0) setAsleep(true);
      else timer = setTimeout(check, left);
    };
    check();
    return () => clearTimeout(timer);
  }, [asleep, called, box, wake]);

  return [asleep, wake];
}

/**
 * Whether the error is opened wide without room. A notice over a web page stops its mouse and
 * wheel, so an error waits small in the rail until the user opens it, and goes small again on a
 * press outside `box` or Escape.
 */
function useOpened(error: News | null, room: boolean, box: RefObject<HTMLElement | null>) {
  /** The error that was opened, so the next one starts small, and whether a key did it. */
  const [opened, setOpened] = useState<{ error: News; byKey: boolean } | null>(null);
  const returnFocus = useRef(false);
  const isOpened = !room && error !== null && opened?.error === error;

  useEffect(() => {
    if (room) return setOpened(null);
    if (!isOpened) return;
    const onPress = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (box.current?.contains(target) || target?.closest?.('[role="menu"]')) return;
      setOpened(null);
    };
    const onKey = (e: KeyboardEvent) => {
      // A menu or dialog over it closes first.
      if (e.key !== "Escape" || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      returnFocus.current = true;
      setOpened(null);
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [room, isOpened, box]);

  useLayoutEffect(() => {
    if (isOpened || !returnFocus.current) return;
    returnFocus.current = false;
    box.current?.querySelector<HTMLElement>(".cat-news-open")?.focus({ preventScroll: true });
  }, [isOpened, box]);

  return {
    isOpened,
    byKey: opened?.byKey ?? false,
    open: (byKey: boolean) => error && setOpened({ error, byKey }),
  };
}

/** Tony's own place, under the projects. He says who needs you, and what just happened. */
export function CatCorner({
  workspaces,
  activeWorkspaceId,
  windowFocused,
  visiblePaneIds,
  room,
  onGo,
}: CatCornerProps) {
  const marks = useSessionMarks();
  const asked = useQuestions();
  const news = useNews();
  const here = useCatInCorner();
  const active = useActive(windowFocused);
  const box = useRef<HTMLDivElement>(null);
  const [asleep, wake] = useSleep(asked, news, box);

  useEffect(() => {
    for (const id of visiblePaneIds) {
      if (marks[id] === "done" && isInFront(id, { windowFocused, visiblePaneIds })) noteSeen(id);
    }
  }, [marks, windowFocused, visiblePaneIds]);

  const questions = asked.flatMap(({ paneId }) => {
    for (const workspace of workspaces) {
      const pane = workspace.panes.find((p) => p.id === paneId);
      if (pane) return [{ workspace, pane }];
    }
    return [];
  });
  const elsewhere = questions.filter(({ pane }) => !isInFront(pane.id, { windowFocused, visiblePaneIds }));
  const first = elsewhere[0];
  const who = first && (first.pane.kind.type === "agent" ? AGENT_BRAND[first.pane.kind.agent].label : first.pane.title);
  const failedHere = workspaces
    .find((w) => w.id === activeWorkspaceId)
    ?.panes.some((p) => markFor(p, marks) === "failed");

  const mood = catMood({
    asks: questions.length > 0,
    news: news?.kind ?? null,
    failedHere: failedHere ?? false,
    asleep,
    working: workspaces.some((w) => w.panes.some((p) => markFor(p, marks) === "working")),
  });

  const bubble = room && first !== undefined;
  const error = news?.kind === "bad" ? news : null;
  const notice = useOpened(error, room, box);
  const wide = room ? bubble || news !== null : notice.isOpened;
  /** An error that waits, small, to be opened. */
  const folded = !room && error !== null && !notice.isOpened;

  return (
    <div
      ref={box}
      className="cat-corner"
      data-up={wide || undefined}
      data-cockpit-overlay={notice.isOpened || undefined}
    >
      <div className="sr-only" aria-live="polite">
        {first && `${who} has a question in ${first.workspace.name}`}
      </div>
      {here && <LiveCat mood={mood} width={wide ? 104 : 76} paws={wide} active={active} onWake={wake} />}
      {news && (
        <div
          role={news.kind === "bad" ? "alert" : "status"}
          className="cat-bubble cat-news"
          data-small={!wide || undefined}
        >
          {folded ? (
            // A click without a pointer comes from a key.
            <button type="button" className="cat-news-open" onClick={(e) => notice.open(e.detail === 0)}>
              <TriangleAlert size={14} aria-hidden="true" />
              <span aria-hidden="true">Error</span>
              <span className="sr-only">{news.text}</span>
            </button>
          ) : (
            <>
              <span className="min-w-0 flex-1">{news.text}</span>
              {error && (
                <IconButton small label="Dismiss" autoFocus={notice.isOpened && notice.byKey} onClick={closeNews}>
                  <X size={14} aria-hidden="true" />
                </IconButton>
              )}
            </>
          )}
        </div>
      )}
      {bubble && (
        <button
          type="button"
          className="cat-bubble cat-question"
          onClick={() => onGo(first.workspace.id, first.pane.id)}
        >
          <b>{who} has a question</b>
          in {first.workspace.name}
          {elsewhere.length > 1 && <span className="cat-more">{elsewhere.length - 1} more</span>}
        </button>
      )}
    </div>
  );
}
