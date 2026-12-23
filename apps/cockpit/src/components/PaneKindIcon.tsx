import { FileCode2, Folder, Gauge, Globe, SquareTerminal } from "lucide-react";
import type { PaneKind } from "../types";
import { AgentBrandIcon } from "./BrandIcons";

const ICONS = { files: Folder, editor: FileCode2, system: Gauge, webpage: Globe, terminal: SquareTerminal };

export function PaneKindIcon({ kind, size = 16 }: { kind: PaneKind; size?: number }) {
  if (kind.type === "agent") return <AgentBrandIcon agent={kind.agent} size={size} />;
  const Icon = ICONS[kind.type];
  return <Icon size={size} aria-hidden="true" className="shrink-0" />;
}
