import { describe, expect, it } from "vitest";
import { paneMove } from "./paneMotion";

const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("how a pane that moved is shown", () => {
  it("does nothing when it is where it was", () => {
    expect(paneMove(box(0, 0, 400, 600), box(0, 0, 400, 600))).toBeNull();
  });

  it("changes a pane that got smaller at once", () => {
    expect(paneMove(box(0, 0, 1000, 600), box(0, 0, 400, 600))).toBeNull();
    expect(paneMove(box(0, 0, 1000, 600), box(600, 200, 400, 400))).toBeNull();
  });

  it("uncovers a pane that grew, from where it was", () => {
    expect(paneMove(box(0, 0, 400, 600), box(0, 0, 1000, 600))).toEqual([
      { clipPath: "inset(0px 600px 0px 0px round 12px)" },
      { clipPath: "inset(0px round 12px)" },
    ]);
    expect(paneMove(box(600, 300, 400, 300), box(0, 0, 1000, 600))?.[0]).toEqual({
      clipPath: "inset(300px 0px 0px 600px round 12px)",
    });
  });

  it("fades in a pane that went somewhere else altogether", () => {
    expect(paneMove(box(0, 0, 400, 600), box(400, 0, 400, 600))).toEqual([{ opacity: 0.4 }, { opacity: 1 }]);
  });
});
