import type { LayoutPreset } from "../types";
import type { LayoutPresetId } from "../layout";
import { shortcutLabel } from "../lib/shortcuts";
import { useShortcutConfig } from "../lib/shortcutStore";
import { Maximize2, LayoutGrid } from "lucide-react";
import { Menu } from "./ui";

export interface LayoutPickerProps {
  activeLayout: LayoutPreset;
  activePresetId: LayoutPresetId | null;
  paneCount: number;
  onApplyLayoutPreset: (preset: LayoutPresetId) => void;
  onEqualizeLayout: () => void;
  onToggleFocus: () => void;
}

interface PresetItem {
  id: LayoutPresetId;
  label: string;
  /** What it was called up to 0.2.8; Search still finds it. */
  before: string;
  minPanes: number;
  /** Columns, then one `grid-area` per box. */
  drawing: [columns: string, ...areas: string[]];
}

export const LAYOUTS: readonly PresetItem[] = [
  { id: "auto", label: "Auto", before: "Auto Balance", minPanes: 2, drawing: ["1fr 1fr", "1/1/3/2", "1/2/2/3", "2/2/3/3"] },
  { id: "one_plus_two", label: "1 + 2", before: "1+2 Split", minPanes: 3, drawing: ["1fr 1fr", "1/1/3/2", "1/2/2/3", "2/2/3/3"] },
  { id: "two_plus_one", label: "2 + 1", before: "2+1 (Wide Bottom)", minPanes: 3, drawing: ["1fr 1fr", "1/1/2/2", "1/2/2/3", "2/1/3/3"] },
  { id: "grid_2x2", label: "Grid", before: "2x2 Grid", minPanes: 3, drawing: ["1fr 1fr", "1/1/2/2", "1/2/2/3", "2/1/3/2", "2/2/3/3"] },
  { id: "columns", label: "Columns", before: "Columns", minPanes: 2, drawing: ["1fr 1fr 1fr", "1/1/2/2", "1/2/2/3", "1/3/2/4"] },
  { id: "rows", label: "Rows", before: "Rows", minPanes: 2, drawing: ["1fr", "1/1/2/2", "2/1/3/2", "3/1/4/2"] },
  { id: "split70_30", label: "70 / 30", before: "70/30 Split", minPanes: 2, drawing: ["7fr 3fr", "1/1/2/2", "1/2/2/3"] },
  { id: "split50_50", label: "50 / 50", before: "50/50 Split", minPanes: 2, drawing: ["1fr 1fr", "1/1/2/2", "1/2/2/3"] },
];

function currentLayout({ activeLayout, activePresetId }: LayoutPickerProps): PresetItem | undefined {
  if (activeLayout === "focus") return undefined;
  return LAYOUTS.find((l) => l.id === (activePresetId ?? activeLayout));
}

export function layoutName(props: LayoutPickerProps): string {
  return currentLayout(props)?.label ?? "one session";
}

function Drawing({ of: [columns, ...areas] }: { of: PresetItem["drawing"] }) {
  return (
    <span className="layout-drawing" style={{ gridTemplateColumns: columns }}>
      {areas.map((gridArea) => (
        <span key={gridArea} style={{ gridArea }} />
      ))}
    </span>
  );
}

export function LayoutMenu({
  anchor,
  onClose,
  ...props
}: LayoutPickerProps & { anchor: HTMLElement; onClose: () => void }) {
  const shortcuts = useShortcutConfig();
  const current = currentLayout(props);
  return (
    <Menu
      label="Layout"
      anchor={anchor}
      side="below-end"
      onClose={onClose}
      items={[
        ...LAYOUTS.map((layout) => ({
          tile: true,
          label: layout.label,
          icon: <Drawing of={layout.drawing} />,
          current: layout === current,
          disabled: props.paneCount < layout.minPanes,
          note: props.paneCount < layout.minPanes ? `Needs ${layout.minPanes} sessions` : undefined,
          onSelect: () => props.onApplyLayoutPreset(layout.id),
        })),
        "line",
        {
          label: "Make all the same size",
          icon: <LayoutGrid size={16} />,
          disabled: props.paneCount < 2,
          onSelect: props.onEqualizeLayout,
        },
        {
          label: props.activeLayout === "focus" ? "Show all sessions" : "Show only this session",
          icon: <Maximize2 size={16} />,
          shortcut: shortcutLabel(shortcuts, "focus-layout"),
          onSelect: props.onToggleFocus,
        },
      ]}
    />
  );
}
