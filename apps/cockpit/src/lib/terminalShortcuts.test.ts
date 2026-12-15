import { describe, expect, it } from "vitest";
import {
  bytesToBase64,
  chunkBytes,
  classifyTerminalKeyEvent,
  decodeOsc52Payload,
  getShortcutLabels,
  type KeyEventLike,
} from "./terminalShortcuts";

function key(partial: Partial<KeyEventLike> & { key: string }): KeyEventLike {
  return {
    type: "keydown",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...partial,
  };
}

describe("classifyTerminalKeyEvent", () => {
  it("never lets Ctrl+Shift+C fall through to SIGINT on any platform", () => {
    for (const platform of ["linux", "windows", "macos"] as const) {
      expect(
        classifyTerminalKeyEvent(key({ key: "C", ctrlKey: true, shiftKey: true }), platform, true)
      ).toBe("copy");
      expect(
        classifyTerminalKeyEvent(key({ key: "C", ctrlKey: true, shiftKey: true }), platform, false)
      ).toBe("copy-noop");
    }
  });

  it("handles Ctrl+Shift+V and Ctrl/Shift+Insert universally", () => {
    for (const platform of ["linux", "windows", "macos"] as const) {
      expect(
        classifyTerminalKeyEvent(key({ key: "V", ctrlKey: true, shiftKey: true }), platform, false)
      ).toBe("paste");
      expect(
        classifyTerminalKeyEvent(key({ key: "Insert", ctrlKey: true }), platform, true)
      ).toBe("copy");
      expect(
        classifyTerminalKeyEvent(key({ key: "Insert", ctrlKey: true }), platform, false)
      ).toBe("copy-noop");
      expect(
        classifyTerminalKeyEvent(key({ key: "Insert", shiftKey: true }), platform, false)
      ).toBe("paste");
    }
  });

  it("keeps Ctrl+C as SIGINT and Ctrl+V as passthrough on Linux", () => {
    expect(
      classifyTerminalKeyEvent(key({ key: "c", ctrlKey: true }), "linux", true)
    ).toBe("passthrough");
    expect(
      classifyTerminalKeyEvent(key({ key: "c", ctrlKey: true }), "linux", false)
    ).toBe("passthrough");
    expect(
      classifyTerminalKeyEvent(key({ key: "v", ctrlKey: true }), "linux", false)
    ).toBe("passthrough");
  });

  it("uses smart Ctrl+C (copy if selected, SIGINT if not) and Ctrl+V paste on Windows", () => {
    expect(
      classifyTerminalKeyEvent(key({ key: "c", ctrlKey: true }), "windows", true)
    ).toBe("copy");
    expect(
      classifyTerminalKeyEvent(key({ key: "c", ctrlKey: true }), "windows", false)
    ).toBe("passthrough");
    expect(
      classifyTerminalKeyEvent(key({ key: "v", ctrlKey: true }), "windows", false)
    ).toBe("paste");
  });

  it("uses Cmd+C/V/A on macOS and keeps Ctrl+C as SIGINT", () => {
    expect(
      classifyTerminalKeyEvent(key({ key: "c", metaKey: true }), "macos", true)
    ).toBe("copy");
    expect(
      classifyTerminalKeyEvent(key({ key: "c", metaKey: true }), "macos", false)
    ).toBe("copy-noop");
    expect(
      classifyTerminalKeyEvent(key({ key: "v", metaKey: true }), "macos", false)
    ).toBe("paste");
    expect(
      classifyTerminalKeyEvent(key({ key: "a", metaKey: true }), "macos", false)
    ).toBe("select-all");
    expect(
      classifyTerminalKeyEvent(key({ key: "c", ctrlKey: true }), "macos", true)
    ).toBe("passthrough");
  });

  it("returns platform-appropriate shortcut labels", () => {
    expect(getShortcutLabels("linux")).toEqual({
      copy: "Ctrl+Shift+C",
      paste: "Ctrl+Shift+V",
      selectAll: "Ctrl+Shift+A",
    });
    expect(getShortcutLabels("windows")).toEqual({
      copy: "Ctrl+C",
      paste: "Ctrl+V",
      selectAll: "Ctrl+Shift+A",
    });
    expect(getShortcutLabels("macos")).toEqual({
      copy: "⌘C",
      paste: "⌘V",
      selectAll: "⌘A",
    });
  });
});

describe("decodeOsc52Payload", () => {
  it("decodes valid UTF-8 base64 OSC 52 write sequences", () => {
    const utf8 = "hello world - café 🚀";
    const b64 = bytesToBase64(new TextEncoder().encode(utf8));
    expect(decodeOsc52Payload(`c;${b64}`)).toBe(utf8);
    expect(decodeOsc52Payload(`;${b64}`)).toBe(utf8);
  });

  it("rejects OSC 52 clipboard read queries (?) for security", () => {
    expect(decodeOsc52Payload("c;?")).toBeNull();
    expect(decodeOsc52Payload(";?")).toBeNull();
  });

  it("rejects malformed or oversized payloads", () => {
    expect(decodeOsc52Payload("no-semicolon")).toBeNull();
    expect(decodeOsc52Payload("c;")).toBeNull();
    expect(decodeOsc52Payload("c;!!!not-base64!!!")).toBeNull();
    const big = bytesToBase64(new Uint8Array(64).fill(65));
    expect(decodeOsc52Payload(`c;${big}`, 16)).toBeNull();
  });
});

describe("chunkBytes", () => {
  it("splits large byte buffers into ordered chunks", () => {
    const input = new Uint8Array([1, 2, 3, 4, 5, 6, 7]);
    const chunks = chunkBytes(input, 3);
    expect(chunks.map((c) => Array.from(c))).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
    expect(chunkBytes(new Uint8Array())).toEqual([]);
  });
});
