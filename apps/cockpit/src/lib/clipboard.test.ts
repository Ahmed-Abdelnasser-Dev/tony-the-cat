import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../types";
import { readPaste, writeClipboardText } from "./clipboard";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      clipboardReadPaste: vi.fn(),
      clipboardWriteText: vi.fn(),
    },
  };
});

describe("clipboard helper", () => {
  const webRead = vi.fn();
  const webWrite = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        readText: webRead,
        writeText: webWrite,
      },
    });
  });

  it("prefers the native clipboard for writing", async () => {
    vi.mocked(api.clipboardWriteText).mockResolvedValueOnce(undefined);
    await writeClipboardText("to-tauri");
    expect(api.clipboardWriteText).toHaveBeenCalledWith("to-tauri");
    expect(webWrite).not.toHaveBeenCalled();
  });

  it("falls back to navigator.clipboard when a native write fails", async () => {
    vi.mocked(api.clipboardWriteText).mockRejectedValueOnce(new Error("no tauri"));
    webWrite.mockResolvedValueOnce(undefined);
    await writeClipboardText("to-web");
    expect(webWrite).toHaveBeenCalledWith("to-web");
  });

  it("reports a failed read instead of asking the webview for its clipboard", async () => {
    vi.mocked(api.clipboardReadPaste).mockRejectedValueOnce(new Error("busy"));
    await expect(readPaste(true)).rejects.toThrow("busy");
    expect(webRead).not.toHaveBeenCalled();
  });
});
