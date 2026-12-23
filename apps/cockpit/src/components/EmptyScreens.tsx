import { useEffect, useState } from "react";
import { Folder, Globe, SquareTerminal } from "lucide-react";
import { DEFAULT_BROWSER_HOME_URL } from "../lib/browserUrl";
import { getWorkspaceIconComponent } from "../lib/workspaceAppearance";
import type { AgentKind, DesktopWorkspace, FolderSuggestion, PaneKind } from "../types";
import { AgentBrandIcon } from "./BrandIcons";
import { CatScene } from "./cat/CatScene";
import { Button } from "./ui";

export function FirstStart({
  suggestions,
  onNew,
  onOpenFolder,
}: {
  suggestions: FolderSuggestion[];
  onNew: () => void;
  onOpenFolder: (folder: FolderSuggestion) => void;
}) {
  return (
    <CatScene
      mood="calm"
      width={150}
      title="Open a project to start"
      text="Pick a folder. Your agents, terminals and pages for it will live here together."
    >
      <div className="mb-5 mt-4">
        <Button kind="main" onClick={onNew}>
          Open a folder
        </Button>
      </div>
      {suggestions.length > 0 && (
        <div className="choices">
          <p className="ui-menu-heading">Folders we found</p>
          {suggestions.slice(0, 5).map((folder) => (
            <button key={folder.path} type="button" onClick={() => onOpenFolder(folder)}>
              <Folder size={16} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{folder.name}</span>
              <small>{folder.source_root}</small>
            </button>
          ))}
        </div>
      )}
    </CatScene>
  );
}

export function EmptyProject({
  name,
  agents,
  onOpen,
}: {
  name: string;
  agents?: AgentKind[];
  onOpen: (kind: PaneKind) => void;
}) {
  const has = (agent: AgentKind) => agents === undefined || agents.includes(agent);
  return (
    <CatScene
      mood="calm"
      title={`What should run in ${name}?`}
      text="Start with an agent, or open a tool."
    >
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {has("claude") && (
          <Button onClick={() => onOpen({ type: "agent", agent: "claude" })}>
            <AgentBrandIcon agent="claude" size={16} />
            Claude Code
          </Button>
        )}
        {has("codex") && (
          <Button onClick={() => onOpen({ type: "agent", agent: "codex" })}>
            <AgentBrandIcon agent="codex" size={16} />
            Codex
          </Button>
        )}
        <Button onClick={() => onOpen({ type: "terminal", shell_id: null })}>
          <SquareTerminal size={16} aria-hidden="true" />
          Terminal
        </Button>
        <Button onClick={() => onOpen({ type: "webpage", url: DEFAULT_BROWSER_HOME_URL })}>
          <Globe size={16} aria-hidden="true" />
          Web page
        </Button>
        <Button onClick={() => onOpen({ type: "files" })}>
          <Folder size={16} aria-hidden="true" />
          Files
        </Button>
      </div>
    </CatScene>
  );
}

const count = (n: number) => (n === 1 ? "1 session" : `${n} sessions`);

/** No project is open: after the start, or when the last one was put to sleep. */
export function Asleep({
  workspaces,
  onSelect,
}: {
  workspaces: DesktopWorkspace[];
  onSelect: (id: string) => void;
}) {
  if (workspaces.length === 1) {
    const [only] = workspaces;
    return (
      <CatScene
        mood="asleep"
        title={`${only.name} is asleep`}
        text={only.panes.length > 0 ? `${count(only.panes.length)} and their scrollback are saved.` : undefined}
      >
        <div className="mt-4">
          <Button kind="main" onClick={() => onSelect(only.id)}>
            Wake it
          </Button>
        </div>
      </CatScene>
    );
  }
  return (
    <CatScene
      mood="asleep"
      title="No project is open"
      text="Your sessions and their scrollback are saved. Pick a project to wake it."
    >
      <ul aria-label="Projects" className="choices mt-5">
        {workspaces.map((ws) => {
          const Icon = getWorkspaceIconComponent(ws.icon);
          return (
            <li key={ws.id}>
              <button type="button" onClick={() => onSelect(ws.id)}>
                <Icon size={16} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{ws.name}</span>
                <small>{count(ws.panes.length)}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </CatScene>
  );
}

const NOTICEABLE_MS = 200;

export function Waking({ name }: { name: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), NOTICEABLE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <CatScene
      mood="looking"
      title={`Waking ${name}`}
      text="Your scrollback is saved. This takes a moment."
    />
  );
}
