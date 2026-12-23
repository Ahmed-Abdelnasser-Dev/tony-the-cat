import { writeClipboardText } from "../../lib/clipboard";
import { tell } from "../../lib/news";
import { relativePath } from "../../lib/paths";
import { api, type DirEntryItem } from "../../types";
import type { MenuItem } from "../ContextMenu";

export interface ExplorerActions {
  open: (item: DirEntryItem) => void;
  copy: (mode: "copy" | "cut", paths: string[]) => void;
  paste: () => void;
  rename: (item: DirEntryItem) => void;
  trash: (paths: string[]) => void;
  create: (kind: "create-file" | "create-dir") => void;
  refresh: () => void;
}

const copyText = (text: string) => () =>
  void writeClipboardText(text).then(
    () => tell("good", "Copied"),
    () => tell("bad", "Copy failed")
  );
const say = (e: unknown) => tell("bad", String(e));

/** The right-click menu of a folder, or of a file and whatever is chosen with it. */
export function menuItems({
  item,
  chosen,
  rootDir,
  dir,
  hasPaste,
  actions,
}: {
  item: DirEntryItem | null;
  /** The paths of the selection. */
  chosen: string[];
  rootDir: string;
  dir: string;
  hasPaste: boolean;
  actions: ExplorerActions;
}): MenuItem[] {
  if (!item) {
    return [
      { label: "New file", onSelect: () => actions.create("create-file") },
      { label: "New folder", onSelect: () => actions.create("create-dir") },
      { label: "Paste", disabled: !hasPaste, separated: true, onSelect: actions.paste },
      { label: "Copy folder path", separated: true, onSelect: copyText(dir) },
      { label: "Show in file manager", onSelect: () => void api.revealPath(dir).catch(say) },
      { label: "Refresh", separated: true, onSelect: actions.refresh },
    ];
  }

  const paths = chosen.includes(item.path) && chosen.length > 1 ? chosen : [item.path];
  const multi = paths.length > 1;

  const items: MenuItem[] = [];
  if (!multi) {
    items.push({ label: "Open", onSelect: () => actions.open(item) });
    items.push({ label: "Open in default app", onSelect: () => void api.openPathDefault(item.path).catch(say) });
  }
  items.push(
    { label: "Copy", shortcut: "Ctrl+C", separated: true, onSelect: () => actions.copy("copy", paths) },
    { label: "Cut", shortcut: "Ctrl+X", onSelect: () => actions.copy("cut", paths) },
    { label: "Paste", shortcut: "Ctrl+V", disabled: !hasPaste, onSelect: actions.paste }
  );
  if (!multi) {
    items.push({ label: "Rename", shortcut: "F2", separated: true, onSelect: () => actions.rename(item) });
  }
  items.push({
    label: multi ? `Move ${paths.length} items to Trash` : "Move to Trash",
    shortcut: "Del",
    separated: multi,
    onSelect: () => actions.trash(paths),
  });
  if (!multi) {
    items.push(
      { label: "Copy path", separated: true, onSelect: copyText(item.path) },
      { label: "Copy relative path", onSelect: copyText(relativePath(rootDir, item.path)) },
      { label: "Copy name", onSelect: copyText(item.name) },
      { label: "Show in file manager", separated: true, onSelect: () => void api.revealPath(item.path).catch(say) }
    );
  }
  return items;
}
