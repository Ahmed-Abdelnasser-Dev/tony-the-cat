import { describe, expect, it } from "vitest";
import { buildPresetTree } from "../layout/presets";
import { cyclePane, findAdjacentPane, reconcileWorkspaceMru } from "./paneNavigation";

const mkPanes = (...ids: string[]) => ids.map((id) => ({ id }));
const VIEWPORT = { width: 1200, height: 800 };

describe("paneNavigation", () => {
  it("cycles panes in visual order with wrap-around", () => {
    const panes = mkPanes("p1", "p2", "p3");
    const tree = buildPresetTree("one_plus_two", ["p1", "p2", "p3"], VIEWPORT);

    expect(cyclePane(tree, panes, "p1", 1)).toBe("p2");
    expect(cyclePane(tree, panes, "p2", 1)).toBe("p3");
    expect(cyclePane(tree, panes, "p3", 1)).toBe("p1");
    expect(cyclePane(tree, panes, "p1", -1)).toBe("p3");
    expect(cyclePane(null, mkPanes("p1"), "p1", 1)).toBeNull();
  });

  it("navigates spatially across a 2x2 grid", () => {
    const panes = mkPanes("tl", "tr", "bl", "br");
    const tree = buildPresetTree("grid_2x2", ["tl", "tr", "bl", "br"], VIEWPORT);

    expect(findAdjacentPane(tree, panes, "tl", "right", VIEWPORT)).toBe("tr");
    expect(findAdjacentPane(tree, panes, "tl", "down", VIEWPORT)).toBe("bl");
    expect(findAdjacentPane(tree, panes, "tl", "left", VIEWPORT)).toBeNull();
    expect(findAdjacentPane(tree, panes, "tl", "up", VIEWPORT)).toBeNull();

    expect(findAdjacentPane(tree, panes, "br", "left", VIEWPORT)).toBe("bl");
    expect(findAdjacentPane(tree, panes, "br", "up", VIEWPORT)).toBe("tr");
    expect(findAdjacentPane(tree, panes, "br", "right", VIEWPORT)).toBeNull();
    expect(findAdjacentPane(tree, panes, "br", "down", VIEWPORT)).toBeNull();
  });

  it("navigates spatially in a 1+2 split (tall left, two stacked right)", () => {
    const panes = mkPanes("left", "topRight", "bottomRight");
    const tree = buildPresetTree("one_plus_two", ["left", "topRight", "bottomRight"], VIEWPORT);

    expect(findAdjacentPane(tree, panes, "topRight", "down", VIEWPORT)).toBe("bottomRight");
    expect(findAdjacentPane(tree, panes, "bottomRight", "up", VIEWPORT)).toBe("topRight");
    expect(findAdjacentPane(tree, panes, "topRight", "left", VIEWPORT)).toBe("left");
    expect(findAdjacentPane(tree, panes, "bottomRight", "left", VIEWPORT)).toBe("left");
    // Moving right from tall left hits one of the right-hand panes
    const fromLeft = findAdjacentPane(tree, panes, "left", "right", VIEWPORT);
    expect(["topRight", "bottomRight"]).toContain(fromLeft);
  });

  it("reconciles workspace MRU order by pinning active first and pruning deleted IDs", () => {
    const workspaces = [{ id: "ws-1" }, { id: "ws-2" }, { id: "ws-3" }];
    expect(reconcileWorkspaceMru(["ws-2", "ws-deleted", "ws-1"], workspaces, "ws-3")).toEqual([
      "ws-3",
      "ws-2",
      "ws-1",
    ]);
    // Keeps existing order when active is already first
    expect(reconcileWorkspaceMru(["ws-2", "ws-3", "ws-1"], workspaces, "ws-2")).toEqual([
      "ws-2",
      "ws-3",
      "ws-1",
    ]);
  });

  it("falls back to the first visual pane when currentPaneId is null or stale", () => {
    const panes = mkPanes("left", "right");
    const tree = buildPresetTree("split50_50", ["left", "right"], VIEWPORT);
    expect(findAdjacentPane(tree, panes, null, "right", VIEWPORT)).toBe("right");
    expect(findAdjacentPane(tree, panes, "missing-pane", "right", VIEWPORT)).toBe("right");
  });
});
