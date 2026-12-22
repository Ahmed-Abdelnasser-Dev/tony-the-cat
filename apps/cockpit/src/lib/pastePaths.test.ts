import { describe, expect, it } from "vitest";
import { formatPaths, sanitizePastedText } from "./pastePaths";

describe("formatPaths", () => {
  it("leaves simple paths alone and joins several with spaces", () => {
    expect(formatPaths(["/home/me/a.png", "/tmp/صورة-1.png"], "linux")).toBe(
      "/home/me/a.png /tmp/صورة-1.png"
    );
    expect(formatPaths(["C:\\Users\\me\\a.png"], "windows")).toBe("C:\\Users\\me\\a.png");
  });

  it("quotes what a shell would split or run", () => {
    expect(formatPaths(["/a b/it's $(x).png"], "linux")).toBe("'/a b/it'\\''s $(x).png'");
    expect(formatPaths(["C:\\My Files\\a&b.png"], "windows")).toBe('"C:\\My Files\\a&b.png"');
  });

  it("leaves out names that contain control characters", () => {
    expect(formatPaths(["/a\nrm -rf x", "/b\x1b[201~", "/ok"], "linux")).toBe("/ok");
  });
});

it("removes escape characters from pasted text", () => {
  expect(sanitizePastedText("a\x1b[201~\nrm\x1b[2\x1b[201~01~")).not.toContain("\x1b");
});
