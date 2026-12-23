import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type FileJobEvent } from "../types";
import { clearFileClipboard, getFileClipboard, setFileClipboard } from "./fileClipboard";
import { getFileJobs, onJobEnd, pasteClipboard, resetFileJobs, startJob, watchJobs } from "./fileJobs";
import { closeNews, getNews } from "./news";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return { ...mod, api: { ...mod.api, startFileJob: vi.fn(), cancelFileJob: vi.fn(), onFileJob: vi.fn() } };
});

let emit: (event: FileJobEvent) => void;

const event = (over: Partial<FileJobEvent> = {}): FileJobEvent => ({
  id: "j1",
  kind: "copy",
  state: "running",
  current: null,
  items_done: 0,
  items_total: 3,
  bytes_done: 0,
  bytes_total: 0,
  results: [],
  error: null,
  ...over,
});

describe("fileJobs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetFileJobs();
    clearFileClipboard();
    closeNews();
    vi.mocked(api.onFileJob).mockImplementation(async (handler) => {
      emit = handler;
      return () => {};
    });
    vi.mocked(api.startFileJob).mockResolvedValue("j1");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a job after 400 ms and drops it when it ends", async () => {
    await startJob("copy", ["/a/x"], "/b");
    emit(event());
    vi.advanceTimersByTime(399);
    expect(getFileJobs()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(getFileJobs().map((j) => j.id)).toEqual(["j1"]);
    emit(event({ items_done: 1 }));
    expect(getFileJobs()[0].items_done).toBe(1);
    emit(event({ state: "done", items_done: 3 }));
    expect(getFileJobs()).toEqual([]);
  });

  it("never shows a job that ends quickly", async () => {
    await startJob("copy", ["/a/x"], "/b");
    emit(event());
    emit(event({ state: "done" }));
    vi.advanceTimersByTime(1000);
    expect(getFileJobs()).toEqual([]);
  });

  it.each([
    ["copy", 12, "Copied 12 items"],
    ["move", 1, "Moved 1 item"],
    ["trash", 2, "Moved 2 items to Trash"],
  ] as const)("says when a %s is done", async (kind, total, text) => {
    await watchJobs();
    emit(event({ kind, state: "done", items_total: total, items_done: total }));
    expect(getNews()).toEqual({ kind: "good", text });
  });

  it("names the failed item and how many finished", async () => {
    await watchJobs();
    emit(event({ state: "failed", items_done: 1, error: "Could not copy /a/y: denied" }));
    expect(getNews()).toEqual({ kind: "bad", text: "Could not copy /a/y: denied. 1 of 3 finished." });
  });

  it("says when a job was cancelled", async () => {
    await watchJobs();
    emit(event({ kind: "move", state: "cancelled", items_done: 2 }));
    expect(getNews()).toEqual({ kind: "note", text: "Move cancelled. 2 of 3 finished." });
  });

  it("tells listeners which folders changed, even when the job ends before its id is known", async () => {
    const ended = vi.fn();
    const stop = onJobEnd(ended);
    vi.mocked(api.startFileJob).mockImplementation(async () => {
      emit(event({ kind: "move", state: "done", results: ["/b/x"], items_total: 1, items_done: 1 }));
      return "j1";
    });
    await startJob("move", ["/a/x"], "/b");
    stop();
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended.mock.calls[0][0]).toMatchObject({ destDir: "/b", folders: ["/b", "/a"], results: ["/b/x"] });
  });

  it("empties a cut clipboard when its paste starts", async () => {
    setFileClipboard({ mode: "cut", paths: ["/a/x", "/a/y"] });
    const pasting = pasteClipboard("/b");
    expect(getFileClipboard()).toBeNull();
    await pasting;
    await pasteClipboard("/b");
    expect(api.startFileJob).toHaveBeenCalledTimes(1);
    expect(api.startFileJob).toHaveBeenCalledWith("move", ["/a/x", "/a/y"], "/b");
  });

  it("keeps a copied clipboard", async () => {
    setFileClipboard({ mode: "copy", paths: ["/a/x"] });
    await pasteClipboard("/b");
    expect(getFileClipboard()).toEqual({ mode: "copy", paths: ["/a/x"] });
  });

  it.each(["failed", "cancelled"] as const)("puts what did not move back when the job %s", async (state) => {
    setFileClipboard({ mode: "cut", paths: ["/a/x", "/a/y"] });
    await pasteClipboard("/b");
    emit(event({ kind: "move", state, items_total: 2, items_done: 1, results: ["/b/x"], error: "no" }));
    expect(getFileClipboard()).toEqual({ mode: "cut", paths: ["/a/y"] });
  });

  it("never puts a cut back over something newer", async () => {
    setFileClipboard({ mode: "cut", paths: ["/a/x"] });
    await pasteClipboard("/b");
    setFileClipboard({ mode: "copy", paths: ["/a/z"] });
    emit(event({ kind: "move", state: "cancelled", items_total: 1 }));
    expect(getFileClipboard()).toEqual({ mode: "copy", paths: ["/a/z"] });
  });

  it("puts a failed cut back into an empty clipboard, whatever happened in between", async () => {
    setFileClipboard({ mode: "cut", paths: ["/a/x"] });
    await pasteClipboard("/b");
    setFileClipboard({ mode: "cut", paths: ["/a/z"] });
    vi.mocked(api.startFileJob).mockResolvedValue("j2");
    await pasteClipboard("/c");
    emit(event({ kind: "move", state: "failed", items_total: 1, error: "no" }));
    expect(getFileClipboard()).toEqual({ mode: "cut", paths: ["/a/x"] });
  });

  it("does not put back a source whose full copy is already in place", async () => {
    setFileClipboard({ mode: "cut", paths: ["/a/x", "/a/y"] });
    await pasteClipboard("/b");
    // The move of x to another disk copied it all, and could not remove the original.
    emit(event({ kind: "move", state: "failed", items_total: 2, items_done: 0, results: ["/b/x"], error: "no" }));
    expect(getFileClipboard()).toEqual({ mode: "cut", paths: ["/a/y"] });
  });

  it("puts the cut back and says why when the job cannot start", async () => {
    vi.mocked(api.startFileJob).mockRejectedValue("Could not start");
    setFileClipboard({ mode: "cut", paths: ["/a/x"] });
    await pasteClipboard("/b");
    expect(getFileClipboard()).toEqual({ mode: "cut", paths: ["/a/x"] });
    expect(getNews()).toEqual({ kind: "bad", text: "Could not start" });
  });
});
