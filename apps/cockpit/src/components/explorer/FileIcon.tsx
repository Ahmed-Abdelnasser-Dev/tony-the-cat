import { fileIconSpec } from "../../lib/fileIcons";
import type { DirEntryItem } from "../../types";

export function FileIcon({ item, size = 16 }: { item: DirEntryItem; size?: number }) {
  const { icon: Icon, colorVar } = fileIconSpec(item.name, item.is_dir);
  return <Icon size={size} aria-hidden="true" style={{ color: colorVar }} />;
}
