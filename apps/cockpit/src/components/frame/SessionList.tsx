import { useState } from "react";
import { GitBranch, Plus, X } from "lucide-react";
import { endedCode, markFor, useQuestions, useSessionMarks } from "../../lib/agentStatus";
import type { DesktopPane, DesktopWorkspace } from "../../types";
import { PaneKindIcon } from "../PaneKindIcon";
import { IconButton, StatusMark } from "../ui";
import { NewSessionMenu, type NewSessionMenuProps } from "./NewSessionMenu";
import { RenameForm } from "./RenameForm";
import { sessionLine } from "./sessionLine";

export interface SessionListProps {
  workspace: DesktopWorkspace;
  dirtyPanes: Record<string, boolean>;
  onFocusPane: (paneId: string) => void;
  onClosePane: (pane: DesktopPane) => void;
  onRename: (name: string) => Promise<void>;
  newMenu: NewSessionMenuProps;
}

/** The open project: its name, branch and sessions. */
export function SessionList({
  workspace,
  dirtyPanes,
  onFocusPane,
  onClosePane,
  onRename,
  newMenu,
}: SessionListProps) {
  // Read here, so a busy agent redraws this list and not the whole window.
  const marks = useSessionMarks();
  const questions = useQuestions();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  return (
    <section aria-label="Sessions" className="session-list">
      <div className="session-list-head">
        <div className="min-w-0 flex-1">
          {renaming === workspace.id ? (
            <RenameForm name={workspace.name} onRename={onRename} onDone={() => setRenaming(null)} />
          ) : (
            <h1>
              <button
                type="button"
                aria-label={`Rename ${workspace.name}`}
                data-tip="Rename"
                onClick={() => setRenaming(workspace.id)}
              >
                {workspace.name}
              </button>
            </h1>
          )}
          {workspace.git_branch && (
            <p className="session-list-branch" data-tip={workspace.git_branch}>
              <GitBranch size={13} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{workspace.git_branch}</span>
            </p>
          )}
        </div>
        <IconButton
          small
          label="New session"
          aria-haspopup="menu"
          aria-expanded={menuAnchor !== null}
          onClick={(e) => {
            const button = e.currentTarget;
            setMenuAnchor((open) => (open ? null : button));
          }}
        >
          <Plus size={16} aria-hidden="true" />
        </IconButton>
      </div>
      <ul>
        {workspace.panes.map((pane) => {
          const mark = markFor(pane, marks);
          const question = questions.find((q) => q.paneId === pane.id)?.message ?? null;
          const line = sessionLine(
            pane,
            workspace.root_dir,
            mark,
            question,
            endedCode(pane.id),
            Boolean(dirtyPanes[pane.id])
          );
          const current = pane.id === workspace.focused_pane_id;
          return (
            <li key={pane.id} className="session" data-current={current || undefined}>
              <button
                type="button"
                aria-current={current || undefined}
                onClick={() => onFocusPane(pane.id)}
                onKeyDown={(e) => {
                  if (e.key !== "Delete") return;
                  e.preventDefault();
                  onClosePane(pane);
                }}
                className="session-open"
              >
                <PaneKindIcon kind={pane.kind} />
                <span className="min-w-0 flex-1">
                  <span className="session-title">{pane.title}</span>
                  {line && <span className="session-line">{line}</span>}
                </span>
              </button>
              <span className="session-end">
                {mark !== "running" && <StatusMark status={mark} />}
                <IconButton small label={`Close ${pane.title}`} onClick={() => onClosePane(pane)}>
                  <X size={14} aria-hidden="true" />
                </IconButton>
              </span>
            </li>
          );
        })}
      </ul>
      {menuAnchor && (
        <NewSessionMenu {...newMenu} anchor={menuAnchor} onClose={() => setMenuAnchor(null)} />
      )}
    </section>
  );
}
