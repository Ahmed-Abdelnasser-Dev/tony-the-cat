import { fileIconSpec } from "../../lib/fileIcons";
import type { DirEntryItem } from "../../types";

export function FileIcon({ item }: { item: DirEntryItem }) {
  const { icon: Icon, colorVar } = fileIconSpec(item.name, item.is_dir);
  return <Icon size={16} aria-hidden="true" style={{ color: colorVar }} />;
}
