import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFileJobs } from "../lib/fileJobs";
import { layPages } from "../lib/pageLayer";
import { api, type FileJobEvent } from "../types";
import { FileJobs } from "./FileJobs";

const platform = vi.hoisted(() => ({ layered: true }));
vi.mock("../lib/pageLayer", () => ({ layPages: vi.fn(), pagesCanGoUnder: () => platform.layered }));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return { ...mod, api: { ...mod.api, cancelFileJob: vi.fn(), onFileJob: vi.fn() } };
});

let emit: (event: FileJobEvent) => void;

const event = (over: Partial<FileJobEvent> = {}): FileJobEvent => ({
  id: "j1",
  kind: "copy",
  state: "running",
  current: "movie.mkv",
  items_done: 2,
  items_total: 12,
  bytes_done: 1024 * 1024,
  bytes_total: 4 * 1024 * 1024,
  results: [],
  error: null,
  ...over,
});

describe("FileJobs", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetFileJobs();
    vi.mocked(api.cancelFileJob).mockResolvedValue(undefined);
    vi.mocked(api.onFileJob).mockImplementation(async (handler) => {
      emit = handler;
      return () => {};
    });
    render(<FileJobs />);
    await act(async () => {});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const show = (...events: FileJobEvent[]) =>
    act(() => {
      events.forEach(emit);
      vi.advanceTimersByTime(400);
    });

  it("shows what is being copied, how far it is, and can cancel it", () => {
    show(event());
    expect(screen.getByText("Copying 3 of 12")).toBeInTheDocument();
    expect(screen.getByText("movie.mkv")).toBeInTheDocument();
    expect(screen.getByText("1.0 MB / 4.0 MB")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.cancelFileJob).toHaveBeenCalledWith("j1");
  });

  it("stacks jobs and counts items when there are no bytes", () => {
    show(event(), event({ id: "j2", kind: "trash", current: null, items_done: 6, bytes_total: 0 }));
    expect(screen.getByText("Moving to Trash 7 of 12")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")[1]).toHaveAttribute("aria-valuenow", "50");
  });

  it("floats as a card the page layer knows about", () => {
    show(event());
    expect(screen.getByText("Copying 3 of 12").closest(".file-job")).toHaveAttribute("data-page-card");
    expect(document.querySelector(".file-jobs")).not.toHaveAttribute("data-docked");
    expect(layPages).toHaveBeenCalled();
  });

  it.each([
    [false, 700, true],
    [false, 200, false],
    [true, 700, false],
  ])("takes its own row only where a page would cover it (layered %s, page bottom %s)", (layered, bottom, docked) => {
    platform.layered = layered;
    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 720);
    const page = document.createElement("div");
    page.className = "browser-page";
    page.dataset.inset = "true";
    page.getBoundingClientRect = () => new DOMRect(400, 100, 590, bottom - 100);
    document.body.append(page);
    show(event());
    expect(document.querySelector(".file-jobs")!.hasAttribute("data-docked")).toBe(docked);
    page.remove();
    platform.layered = true;
    vi.unstubAllGlobals();
  });

  it("announces a job once, politely, without the counts", () => {
    show(event());
    const said = document.querySelector('[aria-live="polite"]')!;
    expect(said).toHaveTextContent("Copying 12 items");
    act(() => emit(event({ items_done: 5 })));
    expect(said.textContent).toBe("Copying 12 items");
  });
});
