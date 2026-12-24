import { useRef, useState, type RefObject } from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Ellipsis,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  Home,
  LayoutList,
  RefreshCw,
} from "lucide-react";
import {
  setExplorerView,
  setShowHidden,
  setSortDescending,
  setSortKey,
  useExplorerSettings,
  type ExplorerView,
  type SortKey,
} from "../../lib/explorerSettings";
import { isRoot } from "../../lib/paths";
import { IconButton, Menu, type MenuEntry } from "../ui";
import { Breadcrumbs } from "./Breadcrumbs";

const VIEW_NAMES: Record<ExplorerView, string> = { list: "List", details: "Details", grid: "Grid" };
const SORT_NAMES: Record<SortKey, string> = { name: "name", modified: "modified", size: "size", type: "type" };

export function ExplorerToolbar({
  rootDir,
  currentDir,
  canGoBack,
  canGoForward,
  loading,
  bounds,
  onBack,
  onForward,
  onUp,
  onNavigate,
  onNewFile,
  onNewFolder,
  onRefresh,
}: {
  rootDir: string;
  currentDir: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  /** The explorer, which the menus stay inside of. */
  bounds: RefObject<HTMLElement | null>;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onNavigate: (dir: string) => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onRefresh: () => void;
}) {
  const { view, sort, descending, hidden } = useExplorerSettings();
  const [open, setOpen] = useState<"view" | "sort" | "more" | null>(null);
  const viewRef = useRef<HTMLButtonElement | null>(null);
  const sortRef = useRef<HTMLButtonElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);

  const viewItems: MenuEntry[] = (Object.keys(VIEW_NAMES) as ExplorerView[]).map((key) => ({
    label: VIEW_NAMES[key],
    checked: view === key,
    onSelect: () => setExplorerView(key),
  }));
  const sortItems: MenuEntry[] = [
    ...(Object.keys(SORT_NAMES) as SortKey[]).map((key) => ({
      label: `Sort by ${SORT_NAMES[key]}`,
      checked: sort === key,
      onSelect: () => setSortKey(key),
    })),
    "line",
    { label: "Ascending", checked: !descending, onSelect: () => setSortDescending(false) },
    { label: "Descending", checked: descending, onSelect: () => setSortDescending(true) },
  ];
  /** A narrow Pane has these here instead of as buttons of their own. */
  const moreItems: MenuEntry[] = [
    { label: "New file", onSelect: onNewFile },
    { label: "New folder", onSelect: onNewFolder },
    { label: "Show hidden files", checked: hidden, onSelect: () => setShowHidden(!hidden) },
    { label: "Refresh folder", disabled: loading, onSelect: onRefresh },
  ];
  const menu =
    open === "view"
      ? { label: "View", anchor: viewRef.current, items: viewItems }
      : open === "sort"
        ? { label: "Sort files", anchor: sortRef.current, items: sortItems }
        : open === "more"
          ? { label: "More actions", anchor: moreRef.current, items: moreItems }
          : null;
  const toggle = (which: "view" | "sort" | "more") => setOpen((v) => (v === which ? null : which));

  return (
    <div className="pane-bar explorer-bar">
      {menu?.anchor && (
        <Menu
          key={menu.label}
          label={menu.label}
          anchor={menu.anchor}
          side="below"
          bounds={bounds.current}
          items={menu.items}
          onClose={() => setOpen(null)}
        />
      )}
      <div className="explorer-nav-group">
        <IconButton small label="Back" disabled={!canGoBack} onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small label="Forward" disabled={!canGoForward} onClick={onForward}>
          <ArrowRight size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small label="Parent folder" disabled={isRoot(currentDir)} onClick={onUp}>
          <ArrowUp size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small label="Project root" disabled={currentDir === rootDir} onClick={() => onNavigate(rootDir)}>
          <Home size={15} aria-hidden="true" />
        </IconButton>
      </div>

      <Breadcrumbs rootDir={rootDir} dir={currentDir} onNavigate={onNavigate} />

      <div className="explorer-actions">
        <IconButton small className="explorer-wide" label="New file" onClick={onNewFile}>
          <FilePlus size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small className="explorer-wide" label="New folder" onClick={onNewFolder}>
          <FolderPlus size={15} aria-hidden="true" />
        </IconButton>
        <IconButton
          small
          className="explorer-wide"
          label={hidden ? "Hide hidden files" : "Show hidden files"}
          pressed={hidden}
          onClick={() => setShowHidden(!hidden)}
        >
          {hidden ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
        </IconButton>
        <IconButton ref={viewRef} small label="Change view" pressed={open === "view"} onClick={() => toggle("view")}>
          <LayoutList size={15} aria-hidden="true" />
        </IconButton>
        <IconButton ref={sortRef} small label="Sort files" pressed={open === "sort"} onClick={() => toggle("sort")}>
          <ArrowDownUp size={15} aria-hidden="true" />
        </IconButton>
        <IconButton small className="explorer-wide" label="Refresh folder" disabled={loading} onClick={onRefresh}>
          <RefreshCw size={15} aria-hidden="true" className={loading ? "animate-spin" : ""} />
        </IconButton>
        <IconButton
          ref={moreRef}
          small
          className="explorer-narrow"
          label="More actions"
          pressed={open === "more"}
          onClick={() => toggle("more")}
        >
          <Ellipsis size={15} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}
