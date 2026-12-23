import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileViewerPane } from "../FileViewerPane";
import { api } from "../../types";

const pdfPage = { getViewport: () => ({ width: 10, height: 10 }), render: () => ({ cancel() {}, promise: Promise.resolve() }) };
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    destroy: () => Promise.resolve(),
    promise: Promise.resolve({ numPages: 3, getPage: () => Promise.resolve(pdfPage) }),
  }),
}));

vi.mock("../../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      readTextFile: vi.fn(),
      readBinaryFile: vi.fn(),
      authorizeMediaPath: vi.fn(),
      revokeMediaPath: vi.fn(),
      reportMediaPlaying: vi.fn(),
      openPathDefault: vi.fn(),
      draftLoad: vi.fn(),
      draftClear: vi.fn(),
      draftSave: vi.fn(),
    },
  };
});

function size(el: Element, sizes: Record<string, number>) {
  for (const [key, value] of Object.entries(sizes)) {
    Object.defineProperty(el, key, { configurable: true, value });
  }
}

const pane = (filePath: string, extra = {}) => (
  <FileViewerPane workspaceId="ws1" paneId="p1" filePath={filePath} {...extra} />
);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.authorizeMediaPath).mockResolvedValue("http://127.0.0.1:1/t");
  vi.mocked(api.revokeMediaPath).mockResolvedValue(undefined);
  vi.mocked(api.reportMediaPlaying).mockResolvedValue(undefined);
  vi.mocked(api.openPathDefault).mockResolvedValue(undefined);
  vi.mocked(api.draftLoad).mockResolvedValue(null);
  vi.mocked(api.draftClear).mockResolvedValue(undefined);
  vi.mocked(api.readBinaryFile).mockResolvedValue(new Uint8Array([1]));
  vi.mocked(api.readTextFile).mockResolvedValue({ content: "# Hi", version: "v", line_ending: "lf", mixed_endings: false });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function media(tag: "audio" | "video" = "audio") {
  await waitFor(() => expect(document.querySelector(tag)).not.toBeNull());
  return document.querySelector(tag) as HTMLMediaElement;
}

describe("audio viewer", () => {
  it("plays and pauses, and says so to the memory manager", async () => {
    const user = userEvent.setup();
    const view = render(pane("/m/play.mp3"));
    const el = await media();
    expect(el).toHaveAttribute("src", "http://127.0.0.1:1/t");
    expect(screen.getByText("play.mp3")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(el.play).toHaveBeenCalled();
    fireEvent.play(el);
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", true);
    size(el, { paused: 0 });
    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(el.pause).toHaveBeenCalled();
    fireEvent.pause(el);
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", false);

    fireEvent.play(el);
    view.unmount();
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", false);
    expect(api.revokeMediaPath).toHaveBeenCalledWith("http://127.0.0.1:1/t");
  });

  it("shows the time, seeks, mutes and sets the volume", async () => {
    const user = userEvent.setup();
    render(pane("/m/seek.mp3"));
    const el = await media();
    size(el, { duration: 3725 });
    fireEvent.loadedMetadata(el);
    expect(screen.getByText("0:00 / 1:02:05")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("slider", { name: "Seek" }), { target: { value: "65" } });
    expect(el.currentTime).toBe(65);
    fireEvent.timeUpdate(el);
    expect(screen.getByText("1:05 / 1:02:05")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(el.muted).toBe(true);
    fireEvent.volumeChange(el);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("slider", { name: "Volume" }), { target: { value: "0.4" } });
    expect(el.volume).toBe(0.4);
    expect(el.muted).toBe(false);
  });

  it("falls back to the default app when the file does not play", async () => {
    render(pane("/m/bad.aac"));
    fireEvent.error(await media());
    expect(screen.getByRole("button", { name: "Open in default app" })).toBeInTheDocument();
    expect(screen.getByText(/Could not play/)).toBeInTheDocument();
  });

  it("revokes a stream that is allowed only after the Pane closed", async () => {
    let allow: (url: string) => void = () => {};
    vi.mocked(api.authorizeMediaPath).mockReturnValue(new Promise((resolve) => (allow = resolve)));
    const view = render(pane("/m/late.mp3"));
    await waitFor(() => expect(api.authorizeMediaPath).toHaveBeenCalled());
    view.unmount();
    await act(async () => allow("http://127.0.0.1:1/late"));
    expect(api.revokeMediaPath).toHaveBeenCalledWith("http://127.0.0.1:1/late");
  });

  it("says it stopped when a playing file fails", async () => {
    render(pane("/m/breaks.mp3"));
    const el = await media();
    fireEvent.play(el);
    fireEvent.error(el);
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", false);
  });

  it("starts over when the Pane shows another file", async () => {
    const view = render(pane("/m/one.mp3"));
    const el = await media();
    size(el, { duration: 60 });
    fireEvent.loadedMetadata(el);
    expect(screen.getByText("0:00 / 1:00")).toBeInTheDocument();
    view.rerender(pane("/m/two.mp3"));
    expect(await screen.findByText("0:00 / --:--")).toBeInTheDocument();
  });

  it.each(["audio", "video"] as const)("goes on where the %s was", async (tag) => {
    const file = tag === "audio" ? "/m/again.mp3" : "/m/again.mp4";
    const first = render(pane(file));
    const el = await media(tag);
    el.currentTime = 42;
    fireEvent.timeUpdate(el);
    first.unmount();

    render(pane(file));
    const next = await media(tag);
    expect(next.currentTime).toBe(0);
    fireEvent.loadedMetadata(next);
    expect(next.currentTime).toBe(42);
  });

  it("reports a playing video too", async () => {
    render(pane("/m/v.mp4"));
    const el = await media("video");
    fireEvent.play(el);
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", true);
    fireEvent.ended(el);
    expect(api.reportMediaPlaying).toHaveBeenLastCalledWith("p1", false);
  });
});

describe("image zoom", () => {
  async function image() {
    render(pane("/i/big.png"));
    const img = await screen.findByRole("img", { name: "big.png" });
    size(img, { naturalWidth: 1000, naturalHeight: 500, clientWidth: 400, clientHeight: 200 });
    fireEvent.load(img);
    return img;
  }
  const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

  it("makes the image blob with the type of its extension", async () => {
    await image();
    expect(vi.mocked(URL.createObjectURL).mock.calls[0][0]).toMatchObject({ type: "image/png" });
  });

  it("starts the first step at the size shown now and marks Fit or 100%", async () => {
    const user = userEvent.setup();
    const img = await image();
    expect([pressed("Fit"), pressed("100%")]).toEqual(["true", "false"]);
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(img.style.width).toBe("500px");
    expect([pressed("Fit"), pressed("100%")]).toEqual(["false", "false"]);
    await user.click(screen.getByRole("button", { name: "Fit" }));
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(img.style.width).toBe("320px");
    await user.click(screen.getByRole("button", { name: "100%" }));
    expect([pressed("Fit"), pressed("100%")]).toEqual(["false", "true"]);
  });

  it("zooms with Ctrl and the wheel, keeping the point under the pointer", async () => {
    const img = await image();
    const stage = img.parentElement!;
    img.getBoundingClientRect = () => new DOMRect(-stage.scrollLeft, -stage.scrollTop, parseFloat(img.style.width) || 400, (parseFloat(img.style.width) || 400) / 2);
    fireEvent.wheel(stage, { deltaY: -100 });
    expect(img.style.width).toBe("");
    fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 50 });
    const width = parseFloat(img.style.width);
    expect(width).toBeGreaterThan(400);
    // The point a quarter across stays at x = 100.
    expect(stage.scrollLeft).toBeCloseTo(width / 4 - 100, 0);
  });

  it("forgets the wheel's point when the zoom is already at its limit", async () => {
    const user = userEvent.setup();
    const img = await image();
    const stage = img.parentElement!;
    img.getBoundingClientRect = () => new DOMRect(-stage.scrollLeft, -stage.scrollTop, 400, 200);
    await user.click(screen.getByRole("button", { name: "100%" }));
    for (let i = 0; i < 8; i++) await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(img.style.width).toBe("4000px");
    fireEvent.wheel(stage, { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 50 });
    stage.scrollLeft = 10;
    img.getBoundingClientRect = () => new DOMRect(500, 0, 400, 200);
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(stage.scrollLeft).toBe(10);
  });

  it("is dragged when it is larger than the pane", async () => {
    const img = await image();
    const stage = img.parentElement!;
    size(stage, { clientWidth: 400, clientHeight: 200, scrollWidth: 900, scrollHeight: 500 });
    await userEvent.click(screen.getByRole("button", { name: "100%" }));
    stage.scrollLeft = 100;
    fireEvent.pointerDown(img, { button: 0, clientX: 200, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(img, { clientX: 150, clientY: 80, pointerId: 1 });
    expect([stage.scrollLeft, stage.scrollTop]).toEqual([150, 20]);
    fireEvent.pointerUp(img, { pointerId: 1 });
    fireEvent.pointerMove(img, { clientX: 0, clientY: 0, pointerId: 1 });
    expect(stage.scrollLeft).toBe(150);
  });
});

describe("keyboard focus in viewers", () => {
  const focusedAt = { focused: true, focusRequestSeq: 1 };
  const scrollArea = (cls: string) => waitFor(() => {
    const el = document.querySelector(cls);
    expect(el).toHaveFocus();
    return el as HTMLElement;
  });

  it.each([
    ["/f/a.png", ".viewer-stage"],
    ["/f/a.md", ".viewer-doc-wrap"],
    ["/f/a.csv", ".viewer-table-wrap"],
    ["/f/a.svg", ".viewer-stage"],
    ["/f/a.mp4", ".viewer-stage"],
  ])("puts the focus of %s on its scroll area", async (file, cls) => {
    render(pane(file, focusedAt));
    await scrollArea(cls);
  });

  it("leaves the focus alone without a request from the keyboard", async () => {
    render(pane("/f/b.png", { focused: true, focusRequestSeq: 0 }));
    await screen.findByRole("img");
    expect(document.body).toHaveFocus();
  });

  it("does not take the focus from the viewer's own controls", async () => {
    const view = render(pane("/f/c.png", { focused: false, focusRequestSeq: 1 }));
    await screen.findByRole("img");
    const button = screen.getByRole("button", { name: "Zoom in" });
    act(() => button.focus());
    view.rerender(pane("/f/c.png", focusedAt));
    expect(button).toHaveFocus();
  });

  it("puts the focus of an audio pane on Play", async () => {
    render(pane("/f/a.mp3", focusedAt));
    await waitFor(() => expect(screen.getByRole("button", { name: "Play" })).toHaveFocus());
  });

  it("changes PDF pages with Left and Right", async () => {
    render(pane("/f/a.pdf", focusedAt));
    await screen.findByText("Page 1 of 3");
    const area = await scrollArea(".viewer-stage");
    fireEvent.keyDown(area, { key: "ArrowRight" });
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
  });

  it("changes PowerPoint slides with Left and Right", async () => {
    const slide = strToU8("<p:sld><a:p><a:r><a:t>x</a:t></a:r></a:p></p:sld>");
    vi.mocked(api.readBinaryFile).mockResolvedValue(
      zipSync({ "ppt/slides/slide1.xml": slide, "ppt/slides/slide2.xml": slide })
    );
    render(pane("/f/a.pptx", focusedAt));
    await screen.findByText("Slide 1 of 2");
    const area = await scrollArea(".viewer-doc-wrap");
    fireEvent.keyDown(area, { key: "ArrowRight" });
    fireEvent.keyDown(area, { key: "ArrowRight" });
    expect(screen.getByText("Slide 2 of 2")).toBeInTheDocument();
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    expect(screen.getByText("Slide 1 of 2")).toBeInTheDocument();
  });
});
