import { useEffect } from "react";
import { X } from "lucide-react";
import { markFor, noteSeen, useQuestions, useSessionMarks } from "../../lib/agentStatus";
import { useCatInCorner } from "../../lib/catPlace";
import { closeNews, useNews } from "../../lib/news";
import type { DesktopWorkspace } from "../../types";
import { AGENT_BRAND } from "../BrandIcons";
import { IconButton } from "../ui";
import { Tony, type Mood } from "./Tony";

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

const NEWS_MOOD: Record<"good" | "bad" | "note", Mood> = { good: "done", bad: "wrong", note: "looking" };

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
  const shownNews = first ? null : news;
  const failedHere = workspaces
    .find((w) => w.id === activeWorkspaceId)
    ?.panes.some((p) => markFor(p, marks) === "failed");

  let mood: Mood = "calm";
  if (questions.length > 0) mood = "needs-you";
  else if (shownNews) mood = NEWS_MOOD[shownNews.kind];
  else if (failedHere) mood = "wrong";

  const bubble = room && first !== undefined;
  // An error is never lost: without room it covers a page for as long as it is shown.
  const wide = bubble || (shownNews !== null && (room || shownNews.kind === "bad"));

  return (
    <div
      className="cat-corner"
      data-up={wide || undefined}
      data-cockpit-overlay={(wide && !room) || undefined}
    >
      <div className="sr-only" aria-live="polite">
        {first && `${who} has a question in ${first.workspace.name}`}
      </div>
      {here && <Tony mood={mood} width={wide ? 104 : 76} paws={wide} />}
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
      {shownNews && (
        <div
          role={shownNews.kind === "bad" ? "alert" : "status"}
          className="cat-bubble cat-news"
          data-small={!wide || undefined}
        >
          <span className="min-w-0 flex-1">{shownNews.text}</span>
          {shownNews.kind === "bad" && (
            <IconButton small label="Dismiss" onClick={closeNews}>
              <X size={14} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      )}
    </div>
  );
}
