import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDownAZ, ArrowUpAZ, Folder, History, Plus } from "lucide-react";
import { markFor, mostUrgent, useSessionMarks } from "../../lib/agentStatus";
import {
  getWorkspaceColorSwatch,
  getWorkspaceIconComponent,
  moveWorkspaceId,
  resolveWorkspaceActivityState,
  sortWorkspaceIds,
  type WorkspaceSortMode,
} from "../../lib/workspaceAppearance";
import type { DesktopWorkspace } from "../../types";
import { PaneKindIcon } from "../PaneKindIcon";
import { IconButton, markName, Menu, StatusMark, type MenuEntry, type SessionMark } from "../ui";
import { ProjectMenu, type ProjectMenuActions } from "./ProjectMenu";
import { RenameForm } from "./RenameForm";
import { shortName } from "./shortName";

export interface ProjectRailProps {
  loading: boolean;
  workspaces: DesktopWorkspace[];
  activeWorkspaceId: string | null;
  pendingWorkspaceId: string | null;
  asleepWorkspaceIds: ReadonlySet<string>;
  /** The card about a project covers the list, so without a list there is only a tooltip. */
  listOpen: boolean;
  onSwitch: (id: string) => void;
  onNew: () => void;
  onReorder: (ids: string[]) => void;
  menu: ProjectMenuActions;
  /** The place under the projects. */
  foot: ReactNode;
}

const CARD_DELAY_MS = 350;

/** The parent folder name of `rootDir`, used when two Workspaces share a name. */
function parentFolder(rootDir: string): string | null {
  const parts = rootDir.replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : null;
}

interface Opened {
  what: "menu" | "rename" | "add" | "card";
  id: string;
  anchor: HTMLElement;
}

export function ProjectRail({
  loading,
  workspaces,
  activeWorkspaceId,
  pendingWorkspaceId,
  asleepWorkspaceIds,
  listOpen,
  onSwitch,
  onNew,
  onReorder,
  menu,
  foot,
}: ProjectRailProps) {
  // Read here, so a busy agent redraws the rail and not the whole window.
  const marks = useSessionMarks();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const cardTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(cardTimer.current), []);
  // The last mark of each project, also of the open one that shows none: only a change pops.
  const lastMarks = useRef(new Map<string, { mark: SessionMark; isNew: boolean }>());

  const ids = workspaces.map((w) => w.id);
  const nameCounts = new Map<string, number>();
  for (const ws of workspaces) nameCounts.set(ws.name, (nameCounts.get(ws.name) ?? 0) + 1);
  for (const id of lastMarks.current.keys()) if (!ids.includes(id)) lastMarks.current.delete(id);
  const subject = workspaces.find((w) => w.id === opened?.id);

  const open = (next: Opened | null) => {
    clearTimeout(cardTimer.current);
    setOpened(next);
  };
  const hideCard = () => {
    clearTimeout(cardTimer.current);
    setOpened((o) => (o?.what === "card" ? null : o));
  };

  const move = (ws: DesktopWorkspace, delta: 1 | -1) => {
    const from = ids.indexOf(ws.id);
    const to = from + delta;
    if (to < 0 || to >= ids.length) return;
    onReorder(moveWorkspaceId(ids, ws.id, ids[to], delta < 0 ? "before" : "after"));
    setAnnouncement(`Moved ${ws.name} ${delta < 0 ? "up" : "down"}`);
  };

  const sort = (label: string, icon: ReactNode, mode: WorkspaceSortMode): MenuEntry => ({
    label,
    icon,
    onSelect: () => {
      onReorder(sortWorkspaceIds(workspaces, mode, activeWorkspaceId, asleepWorkspaceIds));
      setAnnouncement(`Projects sorted: ${label}`);
    },
  });

  return (
    <nav aria-label="Projects" aria-busy={loading} className="rail">
      <ul data-rail-scroll="true" className="rail-projects">
        {loading && [0, 1, 2].map((i) => <li key={i} aria-hidden="true" className="rail-tile rail-loading" />)}
        {workspaces.map((ws, index) => {
          const active = ws.id === activeWorkspaceId;
          const asleep = resolveWorkspaceActivityState(ws.id, activeWorkspaceId, asleepWorkspaceIds) === "inactive";
          const urgent = mostUrgent(ws.panes.map((p) => markFor(p, marks)));
          const own = urgent === "running" ? null : urgent;
          const last = lastMarks.current.get(ws.id);
          const seen = { mark: own, isNew: !active && !!last && (last.mark !== own || last.isNew) };
          lastMarks.current.set(ws.id, seen);
          const mark = active ? null : own;
          const says = markName(mark)?.toLowerCase() ?? (asleep ? "asleep" : null);
          const duplicate = (nameCounts.get(ws.name) ?? 0) > 1;
          const hint = duplicate ? parentFolder(ws.root_dir) : null;
          const labelName = hint ? `${ws.name} (${hint})` : ws.name;
          const lines = hint ? [shortName(ws.name)[0], shortName(hint)[0]] : shortName(ws.name);
          const Icon = getWorkspaceIconComponent(ws.icon);
          const swatch = getWorkspaceColorSwatch(ws.color);
          const colors = swatch
            ? ({ "--own-dark": swatch.darkFg, "--own-light": swatch.lightFg } as CSSProperties)
            : undefined;
          const canMove = ids.length > 1;
          return (
            <li
              key={ws.id}
              data-workspace-id={ws.id}
              data-drop={drop?.id === ws.id ? drop.position : undefined}
              onDragOver={(e) => {
                if (!dragId || dragId === ws.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const box = e.currentTarget.getBoundingClientRect();
                const position = e.clientY < box.top + box.height / 2 ? "before" : "after";
                setDrop((d) => (d?.id === ws.id && d.position === position ? d : { id: ws.id, position }));
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrop(null);
              }}
              onDrop={(e) => {
                if (!dragId) return;
                e.preventDefault();
                onReorder(moveWorkspaceId(ids, dragId, ws.id, drop?.position ?? "before"));
                setAnnouncement(`Moved ${workspaces.find((w) => w.id === dragId)?.name}`);
                setDragId(null);
                setDrop(null);
              }}
            >
              <button
                type="button"
                disabled={pendingWorkspaceId === ws.id}
                draggable={canMove}
                aria-current={active || undefined}
                aria-label={says ? `${labelName}, ${says}` : labelName}
                data-asleep={asleep || undefined}
                data-dragging={dragId === ws.id || undefined}
                data-tip={listOpen ? undefined : labelName}
                className="rail-project"
                style={colors}
                onClick={() => {
                  open(null);
                  onSwitch(ws.id);
                }}
                onDoubleClick={(e) => open({ what: "rename", id: ws.id, anchor: e.currentTarget })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  open({ what: "menu", id: ws.id, anchor: e.currentTarget });
                }}
                onPointerEnter={(e) => {
                  if (!listOpen || active || (opened && opened.what !== "card")) return;
                  const anchor = e.currentTarget;
                  clearTimeout(cardTimer.current);
                  cardTimer.current = setTimeout(
                    () => setOpened({ what: "card", id: ws.id, anchor }),
                    CARD_DELAY_MS
                  );
                }}
                onPointerLeave={hideCard}
                onFocus={(e) => {
                  if (listOpen && !active && e.currentTarget.matches(":focus-visible")) {
                    setOpened({ what: "card", id: ws.id, anchor: e.currentTarget });
                  }
                }}
                onBlur={hideCard}
                onKeyDown={(e) => {
                  const wantsMenu = e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
                  if (wantsMenu) open({ what: "menu", id: ws.id, anchor: e.currentTarget });
                  else if (e.key === "F2") open({ what: "rename", id: ws.id, anchor: e.currentTarget });
                  else if (e.altKey && e.key === "ArrowUp") move(ws, -1);
                  else if (e.altKey && e.key === "ArrowDown") move(ws, 1);
                  else return;
                  e.preventDefault();
                }}
                onDragStart={(e) => {
                  open(null);
                  setDragId(ws.id);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", ws.id);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDrop(null);
                }}
              >
                <span className="rail-tile">
                  <Icon size={20} aria-hidden="true" />
                  {mark && (
                    // A changed mark is a new element, so it pops; a popped one must not again when moved.
                    <span
                      key={mark}
                      className="rail-mark"
                      data-new={seen.isNew || undefined}
                      onAnimationEnd={(e) => {
                        seen.isNew = false;
                        e.currentTarget.removeAttribute("data-new");
                      }}
                    >
                      <StatusMark status={mark} size={14} />
                    </span>
                  )}
                </span>
                <span className="rail-name">
                  {lines.map((line, i) => (
                    <span key={i} className={hint && i === 1 ? "text-[var(--color-faint)]" : undefined}>
                      {line}
                    </span>
                  ))}
                </span>
              </button>
              {opened?.id === ws.id && opened.what === "menu" && (
                <ProjectMenu
                  workspace={ws}
                  state={active ? "active" : asleep ? "inactive" : "idle"}
                  canMoveUp={index > 0}
                  canMoveDown={index < ids.length - 1}
                  actions={menu}
                  anchor={opened.anchor}
                  onBeginRename={() => open({ ...opened, what: "rename" })}
                  onMove={(delta) => move(ws, delta)}
                  onClose={() => open(null)}
                />
              )}
            </li>
          );
        })}
      </ul>
      <IconButton
        label="Add or sort projects"
        aria-haspopup="menu"
        aria-expanded={opened?.what === "add"}
        onClick={(e) => open(opened?.what === "add" ? null : { what: "add", id: "", anchor: e.currentTarget })}
      >
        <Plus size={18} aria-hidden="true" />
      </IconButton>
      <div className="rail-foot">{foot}</div>

      {opened?.what === "add" && (
        <Menu
          label="Add or sort projects"
          anchor={opened.anchor}
          side="right"
          onClose={() => open(null)}
          items={[
            { label: "Open a folder", icon: <Folder size={16} />, onSelect: onNew },
            ...(ids.length > 1
              ? [
                  { heading: "Sort projects" },
                  sort("Name, A to Z", <ArrowDownAZ size={16} />, "name-asc"),
                  sort("Name, Z to A", <ArrowUpAZ size={16} />, "name-desc"),
                  sort("Active ones first", <History size={16} />, "status"),
                ]
              : []),
          ]}
        />
      )}
      {opened?.what === "rename" && subject && (
        <Menu
          label={`Rename ${subject.name}`}
          anchor={opened.anchor}
          side="right"
          keepOnBlur
          items={[]}
          onClose={() => open(null)}
        >
          <RenameForm
            name={subject.name}
            onRename={async (name) => {
              await menu.onRename(subject.id, name);
              setAnnouncement(`Renamed to ${name}`);
            }}
            onDone={() => {
              opened.anchor.focus({ preventScroll: true });
              open(null);
            }}
          />
        </Menu>
      )}
      {opened?.what === "card" && subject && (
        <ProjectCard
          workspace={subject}
          anchor={opened.anchor}
          asleep={asleepWorkspaceIds.has(subject.id)}
          hint={(nameCounts.get(subject.name) ?? 0) > 1 ? parentFolder(subject.root_dir) : null}
        />
      )}
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
    </nav>
  );
}

function ProjectCard({
  workspace,
  anchor,
  asleep,
  hint,
}: {
  workspace: DesktopWorkspace;
  anchor: HTMLElement;
  asleep: boolean;
  hint: string | null;
}) {
  const marks = useSessionMarks();
  const box = anchor.getBoundingClientRect();
  // Grows upward in the lower half, so it never leaves the window.
  const place: CSSProperties =
    box.top < window.innerHeight / 2 ? { top: box.top } : { bottom: window.innerHeight - box.bottom };
  return createPortal(
    <div role="tooltip" className="project-card" style={{ left: box.right + 6, ...place }}>
      <strong>{hint ? `${workspace.name} (${hint})` : workspace.name}</strong>
      {asleep ? (
        <p>Asleep. Click to wake it.</p>
      ) : (
        workspace.panes.slice(0, 8).map((pane) => (
          <p key={pane.id}>
            <PaneKindIcon kind={pane.kind} />
            <span className="min-w-0 flex-1 truncate">{pane.title}</span>
            <StatusMark status={markFor(pane, marks)} />
          </p>
        ))
      )}
      {!asleep && workspace.panes.length === 0 && <p>No sessions</p>}
    </div>,
    document.body
  );
}
