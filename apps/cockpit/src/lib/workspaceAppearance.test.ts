import { describe, expect, it } from "vitest";
import type { DesktopWorkspace } from "../types";
import {
  WORKSPACE_COLORS,
  WORKSPACE_ICON_CATEGORIES,
  WORKSPACE_ICONS,
  moveWorkspaceId,
  resolveWorkspaceActivityState,
  sortWorkspaceIds,
} from "./workspaceAppearance";

function mkWs(id: string, name: string): DesktopWorkspace {
  return {
    id,
    name,
    root_dir: `/tmp/${name.toLowerCase()}`,
    git_branch: null,
    layout: "split70_30",
    focused_pane_id: null,
    panes: [],
  };
}

describe("workspaceAppearance", () => {
  it("provides 100+ unique curated icons covering tech, work, animals, food, and more", () => {
    expect(WORKSPACE_ICONS.length).toBeGreaterThanOrEqual(100);
    const ids = new Set(WORKSPACE_ICONS.map((i) => i.id));
    expect(ids.size).toBe(WORKSPACE_ICONS.length);
    for (const cat of WORKSPACE_ICON_CATEGORIES) {
      if (cat.id === "all") continue;
      expect(WORKSPACE_ICONS.some((i) => i.category === cat.id)).toBe(true);
    }
    expect(WORKSPACE_COLORS.length).toBeGreaterThanOrEqual(10);
  });

  it("resolves active, idle, and inactive workspace activity states", () => {
    const asleep = new Set(["ws-3"]);
    expect(resolveWorkspaceActivityState("ws-1", "ws-1", asleep)).toBe("active");
    expect(resolveWorkspaceActivityState("ws-2", "ws-1", asleep)).toBe("idle");
    expect(resolveWorkspaceActivityState("ws-3", "ws-1", asleep)).toBe("inactive");
  });

  it("sorts workspaces by name ascending, name descending, and activity status", () => {
    const list = [mkWs("ws-3", "Gamma"), mkWs("ws-1", "Alpha"), mkWs("ws-2", "Beta")];
    const asleep = new Set(["ws-1"]);

    expect(sortWorkspaceIds(list, "name-asc", "ws-2", asleep)).toEqual([
      "ws-1",
      "ws-2",
      "ws-3",
    ]);
    expect(sortWorkspaceIds(list, "name-desc", "ws-2", asleep)).toEqual([
      "ws-3",
      "ws-2",
      "ws-1",
    ]);
    // Active (ws-2) -> Idle (ws-3) -> Inactive/Asleep (ws-1)
    expect(sortWorkspaceIds(list, "status", "ws-2", asleep)).toEqual([
      "ws-2",
      "ws-3",
      "ws-1",
    ]);
  });

  it("reorders workspace IDs before or after a drop target", () => {
    expect(moveWorkspaceId(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
    expect(moveWorkspaceId(["a", "b", "c"], "a", "b", "after")).toEqual(["b", "a", "c"]);
    expect(moveWorkspaceId(["a", "b", "c"], "b", "b", "before")).toEqual(["a", "b", "c"]);
  });
});
