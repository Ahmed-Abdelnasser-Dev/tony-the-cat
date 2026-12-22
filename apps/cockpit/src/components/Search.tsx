import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Folder, Search as SearchIcon, Settings, SquareTerminal } from "lucide-react";
import { markFor, useSessionMarks } from "../lib/agentStatus";
import { searchAll, type PaletteAction, type SearchItem } from "../lib/search";
import { getWorkspaceIconComponent } from "../lib/workspaceAppearance";
import type { DesktopWorkspace } from "../types";
import { AgentBrandIcon } from "./BrandIcons";
import { CatScene } from "./cat/CatScene";
import { PaneKindIcon } from "./PaneKindIcon";
import { Button, Dialog, markName } from "./ui";
import "./search.css";

export interface SearchProps {
  open: boolean;
  projects: DesktopWorkspace[];
  commands: PaletteAction[];
  onProject: (projectId: string) => void;
  onSession: (projectId: string, paneId: string) => void;
  onClose: () => void;
  onFallbackFocus?: () => void;
}

export function Search({ open, onClose, onFallbackFocus, ...rest }: SearchProps) {
  return (
    <Dialog open={open} title="Search" bare top width={600} onClose={onClose} onFallbackFocus={onFallbackFocus}>
      <SearchBody onClose={onClose} {...rest} />
    </Dialog>
  );
}

const COMMAND_ICONS = { workspace: Folder, terminal: SquareTerminal, settings: Settings };

function CommandIcon({ icon }: { icon: PaletteAction["icon"] }) {
  if (icon !== "workspace" && icon !== "terminal" && icon !== "settings") return <AgentBrandIcon agent={icon} size={16} />;
  const Icon = COMMAND_ICONS[icon];
  return <Icon size={16} aria-hidden="true" />;
}

function parts(item: SearchItem): { icon: ReactNode; name: string; of?: string; note?: string | null } {
  if (item.type === "command") {
    return { icon: <CommandIcon icon={item.command.icon} />, name: item.command.label, note: item.command.hint };
  }
  if (item.type === "session") {
    return {
      icon: <PaneKindIcon kind={item.pane.kind} />,
      name: item.pane.title,
      of: item.project.name,
      note: item.mark === "running" ? null : markName(item.mark),
    };
  }
  const Icon = getWorkspaceIconComponent(item.project.icon);
  return { icon: <Icon size={16} aria-hidden="true" />, name: item.project.name, note: item.project.git_branch };
}

function SearchBody({ projects, commands, onProject, onSession, onClose }: Omit<SearchProps, "open" | "onFallbackFocus">) {
  const liveMarks = useSessionMarks();
  // As they were at the start, so that nothing moves away from under the choice.
  const [marks] = useState(liveMarks);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const sections = useMemo(() => {
    const sessions = projects.flatMap((project) =>
      project.panes.map((pane) => ({ project, pane, mark: markFor(pane, marks) }))
    );
    return searchAll(query, projects, sessions, commands);
  }, [query, projects, commands, marks]);
  const items = sections.flatMap((s) => s.items);
  const current = Math.min(index, items.length - 1);
  const chosen = items[current];
  const optionId = (item: SearchItem) => `${listId}-${item.id}`;

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [chosen?.id]);

  const choose = (item: SearchItem) => {
    if (item.type === "project") onProject(item.project.id);
    else if (item.type === "session") onSession(item.project.id, item.pane.id);
    else item.command.run();
    onClose();
  };

  const ask = (next: string) => {
    setQuery(next);
    setIndex(0);
  };

  return (
    <div
      className="search"
      onKeyDown={(e) => {
        // Enter on "Clear search" is for that button.
        if (e.nativeEvent.isComposing || e.target !== inputRef.current) return;
        if (e.key === "ArrowDown") setIndex(Math.min(items.length - 1, current + 1));
        else if (e.key === "ArrowUp") setIndex(Math.max(0, current - 1));
        else if (e.key === "Home") setIndex(0);
        else if (e.key === "End") setIndex(items.length - 1);
        else if (e.key === "Enter" && chosen) choose(chosen);
        else return;
        e.preventDefault();
      }}
    >
      <div className="search-field">
        <SearchIcon size={18} aria-hidden="true" />
        <input
          ref={inputRef}
          autoFocus
          type="text"
          role="combobox"
          aria-label="Search"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={chosen && optionId(chosen)}
          spellCheck={false}
          value={query}
          onChange={(e) => ask(e.target.value)}
          placeholder="Search projects, sessions and commands"
        />
      </div>
      {!chosen && (
        <CatScene
          mood="looking"
          width={124}
          title={`Nothing called "${query}"`}
          text="Check the spelling, or search for a project, session or command."
        >
          <div className="mt-4">
            <Button
              small
              onClick={() => {
                ask("");
                inputRef.current?.focus();
              }}
            >
              Clear search
            </Button>
          </div>
        </CatScene>
      )}
      <div ref={listRef} id={listId} role="listbox" aria-label="Results" hidden={!chosen} className="search-results">
        {sections.map(({ heading, items: found }) => (
          <div key={heading} role="group" aria-label={heading}>
            <div aria-hidden="true" className="ui-menu-heading">
              {heading}
            </div>
            {found.map((item) => {
              const { icon, name, of, note } = parts(item);
              return (
                <button
                  key={item.id}
                  id={optionId(item)}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={item === chosen}
                  className="search-result"
                  onMouseMove={() => setIndex(items.indexOf(item))}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(item)}
                >
                  {icon}
                  <span className="search-name">
                    {name}
                    {of && <span className="search-of"> {of}</span>}
                  </span>
                  {note && (
                    <span className="search-note" data-urgent={heading === "Needs you" || undefined}>
                      {note}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
