import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../types";
import { readClipboardText, writeClipboardText } from "./clipboard";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      clipboardReadText: vi.fn(),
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

  it("prefers Tauri native clipboard over navigator.clipboard", async () => {
    vi.mocked(api.clipboardReadText).mockResolvedValueOnce("from-tauri");
    vi.mocked(api.clipboardWriteText).mockResolvedValueOnce(undefined);

    expect(await readClipboardText()).toBe("from-tauri");
    await writeClipboardText("to-tauri");

    expect(api.clipboardWriteText).toHaveBeenCalledWith("to-tauri");
    expect(webRead).not.toHaveBeenCalled();
    expect(webWrite).not.toHaveBeenCalled();
  });

  it("falls back to navigator.clipboard when Tauri IPC fails", async () => {
    vi.mocked(api.clipboardReadText).mockRejectedValueOnce(new Error("no tauri"));
    vi.mocked(api.clipboardWriteText).mockRejectedValueOnce(new Error("no tauri"));
    webRead.mockResolvedValueOnce("from-web");
    webWrite.mockResolvedValueOnce(undefined);

    expect(await readClipboardText()).toBe("from-web");
    await writeClipboardText("to-web");
    expect(webWrite).toHaveBeenCalledWith("to-web");
  });

  it("throws when both native and web clipboard are unavailable", async () => {
    vi.mocked(api.clipboardReadText).mockRejectedValueOnce(new Error("no tauri"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });

    await expect(readClipboardText()).rejects.toThrow(/unavailable/i);
  });
});
