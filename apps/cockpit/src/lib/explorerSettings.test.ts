import { beforeEach, describe, expect, it } from "vitest";
import { recallFolder, rememberFolder, resetExplorerSettings } from "./explorerSettings";

beforeEach(() => {
  localStorage.clear();
  resetExplorerSettings();
});

describe("the folders of Panes", () => {
  it("keeps the 50 used last, also over a restart", () => {
    for (let i = 0; i < 50; i += 1) rememberFolder(`pane-${i}`, "/p", `/p/${i}`);
    rememberFolder("pane-0", "/p", "/p/again");
    rememberFolder("pane-50", "/p", "/p/50");
    resetExplorerSettings();
    expect(recallFolder("pane-0", "/p")).toBe("/p/again");
    expect(recallFolder("pane-1", "/p")).toBeNull();
    expect(recallFolder("pane-2", "/p")).toBe("/p/2");
    expect(recallFolder("pane-50", "/p")).toBe("/p/50");
  });

  it("forgets a folder kept for another project: a Pane id can be used again", () => {
    rememberFolder("pane-1", "/p", "/p/src");
    expect(recallFolder("pane-1", "/other")).toBeNull();
  });
});
