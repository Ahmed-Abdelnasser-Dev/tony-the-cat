/**
 * Hiding a project unmounts its Panes: that is how a file Pane sleeps, and showing the project
 * mounts them again. See docs/memory-guideline.md.
 */
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetFileWatch } from "../lib/fileWatch";
import { api } from "../types";
import { FileViewerPane } from "./FileViewerPane";

const pdf = vi.hoisted(() => ({ opened: 0, destroyed: 0 }));
vi.mock("pdfjs-dist", () => {
  const page = {
    getViewport: () => ({ width: 10, height: 10 }),
    render: () => ({ cancel() {}, promise: Promise.resolve() }),
    cleanup() {},
  };
  return {
    GlobalWorkerOptions: {},
    getDocument: () => {
      pdf.opened += 1;
      return {
        destroy: () => {
          pdf.destroyed += 1;
          return Promise.resolve();
        },
        promise: Promise.resolve({ numPages: 1, getPage: () => Promise.resolve(page) }),
      };
    },
  };
});
vi.mock("mammoth", () => ({ default: { convertToHtml: () => Promise.resolve({ value: "<p>A letter</p>" }) } }));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  const names = [
    "readTextFile",
    "writeTextFile",
    "readBinaryFile",
    "readSpreadsheet",
    "draftLoad",
    "draftSave",
    "draftClear",
    "authorizeMediaPath",
    "revokeMediaPath",
    "reportMediaPlaying",
    "watchPath",
    "unwatchPath",
    "onPathsChanged",
    "checkWatches",
  ] as const;
  return { ...mod, api: { ...mod.api, ...Object.fromEntries(names.map((name) => [name, vi.fn()])) } };
});

/** The drafts on disk. */
const drafts = new Map<string, string>();
const made: string[] = [];
const revoked: string[] = [];
let onDisk = "";

const deck = zipSync({
  "ppt/slides/slide1.xml": strToU8('<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r"><a:p><a:r><a:t>Hello</a:t></a:r></a:p><a:blip r:embed="rId1"/></p:sld>'),
  "ppt/slides/_rels/slide1.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="../media/a.png"/></Relationships>'),
  "ppt/media/a.png": new Uint8Array([1]),
});

beforeEach(() => {
  drafts.clear();
  made.length = revoked.length = 0;
  pdf.opened = pdf.destroyed = 0;
  resetFileWatch();
  vi.mocked(api.readTextFile).mockImplementation(async () => ({
    content: onDisk,
    version: "v1",
    line_ending: "lf",
    mixed_endings: false,
  }));
  vi.mocked(api.writeTextFile).mockReset();
  vi.mocked(api.draftSave).mockImplementation(async (ws, path, content) => void drafts.set(`${ws} ${path}`, content));
  vi.mocked(api.draftLoad).mockImplementation(async (ws, path) => {
    const content = drafts.get(`${ws} ${path}`);
    return content === undefined ? null : { content, file_changed: false };
  });
  vi.mocked(api.draftClear).mockImplementation(async (ws, path) => void drafts.delete(`${ws} ${path}`));
  vi.mocked(api.readBinaryFile).mockResolvedValue(new Uint8Array([1]));
  vi.mocked(api.readSpreadsheet).mockResolvedValue({
    sheets: ["One"],
    sheet: "One",
    rows: [["head"], ["cell"]],
    total_rows: 2,
    total_columns: 1,
    error: null,
    text_cut: false,
  });
  vi.mocked(api.authorizeMediaPath).mockReset().mockResolvedValue("http://127.0.0.1:1/t");
  vi.mocked(api.revokeMediaPath).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.reportMediaPlaying).mockResolvedValue(undefined);
  vi.mocked(api.watchPath).mockReset().mockResolvedValue(true);
  vi.mocked(api.unwatchPath).mockReset().mockResolvedValue(undefined);
  vi.mocked(api.onPathsChanged).mockResolvedValue(() => {});
  vi.mocked(api.checkWatches).mockResolvedValue(undefined);
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    made.push(`blob:${made.length}`);
    return made[made.length - 1];
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
  // jsdom lays nothing out: every image of a document counts as in view.
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private seen: (entries: unknown[]) => void) {}
      observe(target: Element) {
        this.seen([{ target, isIntersecting: true }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pane = (filePath: string) => <FileViewerPane workspaceId="ws1" paneId="p1" filePath={filePath} />;

const editor = async () => {
  const box = await screen.findByRole("textbox", { name: "File editor" });
  return EditorView.findFromDOM(box)!;
};

/** Types at the end of the text, as far as the editor can tell. */
const type = (view: EditorView, insert: string) =>
  view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: "input.type" });

describe("an unsaved draft over sleep and wake", () => {
  it("comes back whole in the editor, though the project was hidden before typing paused", async () => {
    onDisk = "kept\n";
    const awake = render(pane("/proj/a.txt"));
    const view = await editor();
    await waitFor(() => expect(view.state.doc.toString()).toBe(onDisk));
    act(() => {
      type(view, "typed ü 猫\n\ttab");
      awake.unmount();
    });

    render(pane("/proj/a.txt"));
    const back = await editor();
    await waitFor(() => expect(back.state.doc.toString()).toBe("kept\ntyped ü 猫\n\ttab"));
    expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(api.writeTextFile).not.toHaveBeenCalled();
  });

  it.each([
    ["/proj/a.md", "Edit markdown", "# Title\n", "\nmore words"],
    ["/proj/a.csv", "Edit raw", "name\n", "more words"],
  ])("comes back whole through the preview (%s)", async (file, edit, saved, typed) => {
    const user = userEvent.setup();
    // Tables draw only the rows in view.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(280);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
    onDisk = saved;
    const awake = render(pane(file));
    await user.click(await screen.findByRole("button", { name: edit }));
    const view = await editor();
    await waitFor(() => expect(view.state.doc.toString()).toBe(saved));
    act(() => type(view, typed));
    await user.click(screen.getByRole("button", { name: "Preview" }));
    await screen.findByText("more words");
    awake.unmount();

    render(pane(file));
    await screen.findByText("more words");
    expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: edit }));
    expect((await editor()).state.doc.toString()).toBe(saved + typed);
    expect(api.writeTextFile).not.toHaveBeenCalled();
  });
});

describe("a file Pane that sleeps holds nothing", () => {
  const picture = () => screen.findByRole("img");
  const player = (tag: string) => waitFor(() => expect(document.querySelector(`${tag}[src]`)).not.toBeNull());

  it.each<[string, string, () => Promise<unknown>, number]>([
    ["/p/a.png", "", picture, 1],
    ["/p/a.svg", "<svg/>", picture, 1],
    ["/p/a.md", "![pic](b.png)", () => waitFor(() => expect(made).toHaveLength(1)), 1],
    ["/p/a.pptx", "", () => waitFor(() => expect(made).toHaveLength(1)), 1],
    ["/p/a.csv", "head\ncell", () => screen.findByRole("button", { name: "Edit raw" }), 0],
    ["/p/a.txt", "text", editor, 0],
    ["/p/a.pdf", "", () => waitFor(() => expect(screen.getByRole("textbox", { name: "Page" })).toBeInTheDocument()), 0],
    ["/p/a.docx", "", () => screen.findByText("A letter"), 0],
    ["/p/a.xlsx", "", () => screen.findByRole("tab", { name: "One" }), 0],
    ["/p/a.mp4", "", () => player("video"), 0],
    ["/p/a.mp3", "", () => player("audio"), 0],
  ])("%s", async (file, content, shown, urls) => {
    onDisk = content;
    if (file.endsWith(".pptx")) vi.mocked(api.readBinaryFile).mockResolvedValue(deck);
    const view = render(pane(file));
    await shown();
    await waitFor(() => expect(api.watchPath).toHaveBeenCalledWith(file));

    view.unmount();

    expect(made).toHaveLength(urls);
    expect(revoked).toEqual(made);
    await waitFor(() => expect(vi.mocked(api.unwatchPath).mock.calls).toEqual(vi.mocked(api.watchPath).mock.calls.map(([p]) => [p])));
    expect(pdf.destroyed).toBe(pdf.opened);
    expect(pdf.opened).toBe(file.endsWith(".pdf") ? 1 : 0);
    expect(api.revokeMediaPath).toHaveBeenCalledTimes(vi.mocked(api.authorizeMediaPath).mock.calls.length);
  });
});
