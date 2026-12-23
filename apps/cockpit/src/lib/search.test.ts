import { describe, expect, it, vi } from "vitest";
import { pane, project } from "../components/frame/testData";
import type { DesktopPane } from "../types";
import { searchAll, type PaletteAction, type SearchItem } from "./search";

const fix = pane("p1", { title: "Fix coupon total", kind: { type: "agent", agent: "codex" } });
const width = pane("p2", { title: "Remember sidebar width", kind: { type: "agent", agent: "claude" } });
const server = pane("p3", { title: "pnpm dev" });
const shop = project("w1", "corner-shop", { git_branch: "fix/coupons", panes: [fix, server] });
const tony = project("w2", "tony-the-cat", { panes: [width] });
const sessions = [
  { project: shop, pane: fix, mark: "working" as const },
  { project: shop, pane: server, mark: "running" as const },
  { project: tony, pane: width, mark: "needs-you" as const },
];
const commands: PaletteAction[] = [
  { id: "new-term", label: "New terminal", icon: "terminal", run: vi.fn() },
  { id: "layout-equalize", label: "Make all the same size", also: ["Equalize Sizes"], icon: "settings", run: vi.fn() },
];

const name = (item: SearchItem) =>
  item.type === "project" ? item.project.name : item.type === "session" ? item.pane.title : item.command.label;
const find = (query: string) =>
  searchAll(query, [shop, tony], sessions, commands).map((s) => [s.heading, ...s.items.map(name)]);

describe("searchAll", () => {
  it("without a query puts sessions that need you first, then projects and commands", () => {
    expect(find("  ")).toEqual([
      ["Needs you", "Remember sidebar width"],
      ["Projects", "corner-shop", "tony-the-cat"],
      ["Commands", "New terminal", "Make all the same size"],
    ]);
  });

  it("finds by name, title and branch, whatever the case", () => {
    expect(find("TONY")).toEqual([["Needs you", "Remember sidebar width"], ["Projects", "tony-the-cat"]]);
    expect(find("Pnpm")).toEqual([["Sessions", "pnpm dev"]]);
    expect(find("FIX/coup")).toEqual([["Projects", "corner-shop"], ["Sessions", "Fix coupon total", "pnpm dev"]]);
  });

  it("finds a renamed session by its agent, and words in any order", () => {
    expect(find("codex")).toEqual([["Sessions", "Fix coupon total"]]);
    expect(find("total shop")).toEqual([["Sessions", "Fix coupon total"]]);
  });

  it("finds a command by its old name and its new one", () => {
    expect(find("equalize")).toEqual([["Commands", "Make all the same size"]]);
    expect(find("same size")).toEqual([["Commands", "Make all the same size"]]);
  });

  it('lists projects for "switch to", but not for a part of those words', () => {
    expect(find("switch to")).toEqual([["Projects", "corner-shop", "tony-the-cat"]]);
    expect(find("switch corner")).toEqual([["Projects", "corner-shop"]]);
    expect(find("wi")).toEqual([["Needs you", "Remember sidebar width"]]);
  });

  it("puts names that begin with the words first", () => {
    const later: DesktopPane = pane("p4", { title: "old pnpm run" });
    const [section] = searchAll("pnpm", [], [{ project: tony, pane: later, mark: null }, sessions[1]], []);
    expect(section.items.map(name)).toEqual(["pnpm dev", "old pnpm run"]);
  });

  it("is empty when nothing is found", () => {
    expect(find("zebra")).toEqual([]);
  });

  it("gives every result an id of its own", () => {
    const ids = searchAll("", [shop, tony], sessions, commands).flatMap((s) => s.items.map((i) => i.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
