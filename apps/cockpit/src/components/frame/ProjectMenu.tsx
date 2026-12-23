import { ArrowDown, ArrowUp, CirclePause, Coffee, Moon, Paintbrush, Pencil, Trash2 } from "lucide-react";
import type { WorkspaceActivityState } from "../../lib/workspaceAppearance";
import type { DesktopWorkspace } from "../../types";
import { Menu, type MenuEntry } from "../ui";

export interface ProjectMenuActions {
  onRename: (id: string, name: string) => Promise<void>;
  onCustomize: (workspace: DesktopWorkspace) => void;
  onKeepAwake: (workspace: DesktopWorkspace) => void;
  onPark: (workspace: DesktopWorkspace) => void;
  onSleep: (workspace: DesktopWorkspace) => void;
  onRemove: (workspace: DesktopWorkspace) => void;
}

export function ProjectMenu({
  workspace,
  state,
  canMoveUp,
  canMoveDown,
  actions,
  anchor,
  onBeginRename,
  onMove,
  onClose,
}: {
  workspace: DesktopWorkspace;
  state: WorkspaceActivityState;
  canMoveUp: boolean;
  canMoveDown: boolean;
  actions: ProjectMenuActions;
  anchor: HTMLElement;
  onBeginRename: () => void;
  onMove: (delta: 1 | -1) => void;
  onClose: () => void;
}) {
  const items: MenuEntry[] = [
    { label: "Rename", icon: <Pencil size={16} />, shortcut: "F2", onSelect: onBeginRename },
    {
      label: "Change icon and color",
      icon: <Paintbrush size={16} />,
      onSelect: () => actions.onCustomize(workspace),
    },
    "line",
  ];
  if (canMoveUp) {
    items.push({ label: "Move up", icon: <ArrowUp size={16} />, shortcut: "Alt+Up", onSelect: () => onMove(-1) });
  }
  if (canMoveDown) {
    items.push({ label: "Move down", icon: <ArrowDown size={16} />, shortcut: "Alt+Down", onSelect: () => onMove(1) });
  }
  if (canMoveUp || canMoveDown) items.push("line");
  items.push({
    label: "Keep awake",
    icon: <Coffee size={16} />,
    checked: Boolean(workspace.keep_awake),
    onSelect: () => actions.onKeepAwake(workspace),
  });
  if (state === "active") {
    items.push({ label: "Make idle", icon: <CirclePause size={16} />, onSelect: () => actions.onPark(workspace) });
  }
  if (state !== "inactive") {
    items.push({ label: "Put to sleep", icon: <Moon size={16} />, onSelect: () => actions.onSleep(workspace) });
  }
  items.push("line", {
    label: "Remove from Tony",
    icon: <Trash2 size={16} />,
    danger: true,
    onSelect: () => actions.onRemove(workspace),
  });
  return <Menu label={workspace.name} anchor={anchor} side="right" items={items} onClose={onClose} />;
}
