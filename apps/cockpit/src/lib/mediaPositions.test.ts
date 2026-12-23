import { describe, expect, it } from "vitest";
import { recallPosition, recallView, rememberPosition, rememberView } from "./mediaPositions";

describe("mediaPositions", () => {
  it("keeps the last 50 files and forgets a file that is back at the start", () => {
    for (let i = 0; i < 51; i += 1) rememberPosition(`/m/${i}.mp3`, i + 1);
    expect(recallPosition("/m/0.mp3")).toBe(0);
    expect(recallPosition("/m/1.mp3")).toBe(2);
    rememberPosition("/m/1.mp3", 0);
    expect(recallPosition("/m/1.mp3")).toBe(0);
  });

  it("counts a file that played again as new", () => {
    for (let i = 0; i < 50; i += 1) rememberPosition(`/n/${i}.mp3`, i + 1);
    rememberPosition("/n/0.mp3", 9);
    rememberPosition("/n/new.mp3", 1);
    expect(recallPosition("/n/0.mp3")).toBe(9);
    expect(recallPosition("/n/1.mp3")).toBe(0);
  });
});

describe("views", () => {
  it("shares the store and its limit with the media positions", () => {
    rememberView("pane", "/f/a.pdf", { page: 3 });
    expect(recallView<{ page: number }>("pane", "/f/a.pdf")).toEqual({ page: 3 });
    expect(recallView("other", "/f/a.pdf")).toBeUndefined();
    for (let n = 0; n < 50; n += 1) rememberPosition(`/more/${n}.mp3`, 1);
    expect(recallView("pane", "/f/a.pdf")).toBeUndefined();
  });
});
