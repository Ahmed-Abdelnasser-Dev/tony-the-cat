import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type DirEntryItem, type TextFile } from "../types";
import { resetExplorerSettings } from "../lib/explorerSettings";
import { resetFileWatch } from "../lib/fileWatch";
import { closeNews, getNews } from "../lib/news";
import { FileExplorerView } from "./FileExplorerView";
import { FileViewerPane } from "./FileViewerPane";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      watchPath: vi.fn(),
      unwatchPath: vi.fn(),
      onPathsChanged: vi.fn(),
      listDirEntries: vi.fn(),
      renamePath: vi.fn(),
      readTextFile: vi.fn(),
      writeTextFile: vi.fn(),
      draftSave: vi.fn(),
      draftLoad: vi.fn(),
      draftClear: vi.fn(),
      readBinaryFile: vi.fn(),
      readSpreadsheet: vi.fn(),
      authorizeMediaPath: vi.fn(),
      revokeMediaPath: vi.fn(),
      reportMediaPlaying: vi.fn(),
    },
  };
});

let emit: (paths: string[]) => void;
/** The disk, as far as the tests need one. */
const disk = new Map<string, string>();
const GONE = "No such file or directory (os error 2)";

const textFile = (content: string): TextFile => ({
  content,
  version: `v:${content}`,
  line_ending: "lf",
  mixed_endings: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetFileWatch();
  resetExplorerSettings();
  localStorage.clear();
  closeNews();
  disk.clear();
  vi.mocked(api.watchPath).mockResolvedValue(true);
  vi.mocked(api.unwatchPath).mockResolvedValue(undefined);
  vi.mocked(api.onPathsChanged).mockImplementation(async (handler) => {
    emit = (paths) => handler({ paths });
    return () => {};
  });
  vi.mocked(api.draftSave).mockResolvedValue(undefined);
  vi.mocked(api.draftLoad).mockResolvedValue(null);
  vi.mocked(api.draftClear).mockResolvedValue(undefined);
  vi.mocked(api.authorizeMediaPath).mockResolvedValue("http://127.0.0.1:1/t");
  vi.mocked(api.revokeMediaPath).mockResolvedValue(undefined);
  vi.mocked(api.reportMediaPlaying).mockResolvedValue(undefined);
  vi.mocked(api.readTextFile).mockImplementation(async (path) => {
    const content = disk.get(path);
    if (content === undefined) throw GONE;
    return textFile(content);
  });
  vi.mocked(api.readBinaryFile).mockImplementation(async (path) => {
    const content = disk.get(path);
    if (content === undefined) throw GONE;
    return strToU8(content);
  });
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A change on disk, once the path is watched. */
async function changed(path: string) {
  await waitFor(() => expect(api.watchPath).toHaveBeenCalledWith(path));
  await act(async () => emit([path]));
}

describe("live refresh in the explorer", () => {
  const entry = (path: string, is_dir = false): DirEntryItem => ({
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    is_dir,
    size_bytes: 1,
    modified_ms: 1,
    is_hidden: false,
  });
  const tree = new Map<string, DirEntryItem[]>();
  const row = (name: string) => screen.getByRole("option", { name: new RegExp(`^${name}`) });
  const names = () => screen.getAllByRole("option").map((r) => r.getAttribute("title"));

  beforeEach(() => {
    tree.clear();
    tree.set("/proj", [entry("/proj/out", true), entry("/proj/b.txt")]);
    tree.set("/proj/out", [entry("/proj/out/x.o")]);
    vi.mocked(api.listDirEntries).mockImplementation(async (dir) => {
      const list = tree.get(dir);
      if (!list) throw GONE;
      return [...list];
    });
  });

  const open = () => render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);

  it("lists the folder again by itself, keeping the choice and showing no spinner", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("option", { name: /^b\.txt/ }));
    let answer = (_: DirEntryItem[]) => {};
    vi.mocked(api.listDirEntries).mockImplementationOnce(() => new Promise((done) => (answer = done)));

    await changed("/proj");
    expect(document.querySelector(".animate-spin")).toBeNull();
    await act(async () => answer([...tree.get("/proj")!, entry("/proj/a.txt")]));

    expect(names()).toContain("/proj/a.txt");
    expect(row("b\\.txt")).toHaveAttribute("aria-selected", "true");
    expect(row("b\\.txt")).toHaveFocus();
  });

  it("goes to the nearest folder that exists when the shown one is removed, and says so", async () => {
    const user = userEvent.setup();
    open();
    await user.dblClick(await screen.findByRole("option", { name: /^out/ }));
    await screen.findByRole("option", { name: /^x\.o/ });

    tree.delete("/proj/out");
    tree.set("/proj", [entry("/proj/b.txt")]);
    await changed("/proj/out");

    await waitFor(() => expect(names()).toEqual(["/proj/b.txt"]));
    expect(getNews()?.text).toBe("out was removed. Showing proj");
  });

  it("leaves a name being typed alone and lists again after it", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("option", { name: /^b\.txt/ }));
    await user.keyboard("{F2}");
    const field = screen.getByRole("textbox", { name: "Rename b.txt" });
    await user.type(field, "c");
    const listed = vi.mocked(api.listDirEntries).mock.calls.length;

    tree.get("/proj")!.push(entry("/proj/a.txt"));
    await changed("/proj");
    expect(screen.getByRole("textbox", { name: "Rename b.txt" })).toHaveFocus();
    expect(api.listDirEntries).toHaveBeenCalledTimes(listed);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(names()).toContain("/proj/a.txt"));
  });
});

const pane = (filePath: string, extra = {}) => (
  <FileViewerPane workspaceId="ws1" paneId="p1" filePath={filePath} {...extra} />
);
const editorView = async () => EditorView.findFromDOM(await screen.findByRole("textbox", { name: "File editor" }))!;
const shown = async (text: string) => {
  const view = await editorView();
  await waitFor(() => expect(view.state.doc.toString()).toBe(text));
  return view;
};
const type = (view: EditorView, at: number, insert: string) =>
  act(() => view.dispatch({ changes: { from: at, insert } }));
const banner = () => screen.queryByText(/changed or was deleted on disk/);

describe("live refresh in the editor", () => {
  const open = async (content: string) => {
    disk.set("/proj/a.txt", content);
    render(pane("/proj/a.txt"));
    return shown(content);
  };

  for (const height of [500, 0]) {
    it(`loads new text into a clean editor, keeping the cursor (editor ${height} high)`, async () => {
      const view = await open("one\ntwo\nthree\n");
      Object.defineProperty(view.dom, "clientHeight", { configurable: true, value: height });
      act(() => view.dispatch({ selection: { anchor: 10 } }));
      const dispatch = vi.spyOn(view, "dispatch");

      disk.set("/proj/a.txt", "zero\none\ntwo\nthree\nfour\n");
      await changed("/proj/a.txt");
      await shown("zero\none\ntwo\nthree\nfour\n");

      const head = view.state.selection.main.head;
      expect(view.state.doc.lineAt(head).text).toBe("three");
      expect(head - view.state.doc.lineAt(head).from).toBe(2);
      // Without a size the editor would draw every line of a replaced text, so it starts over.
      const replaced = dispatch.mock.calls.some(([spec]) => "changes" in (spec as object));
      expect(replaced).toBe(height > 0);
      expect(screen.queryByText("Unsaved")).toBeNull();
      act(() => void undo(view));
      expect(view.state.doc.toString()).toBe("zero\none\ntwo\nthree\nfour\n");
    });
  }

  it("keeps unsaved text and asks when the file changes", async () => {
    const view = await open("one");
    type(view, 3, " mine");

    disk.set("/proj/a.txt", "theirs");
    await changed("/proj/a.txt");

    await waitFor(() => expect(banner()).toBeInTheDocument());
    expect(view.state.doc.toString()).toBe("one mine");
  });

  it("does nothing after its own save", async () => {
    vi.mocked(api.writeTextFile).mockImplementation(async (path, content) => {
      disk.set(path, content);
      return { status: "saved", version: textFile(content).version };
    });
    const view = await open("one");
    type(view, 3, " more");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Changes saved");
    type(view, 0, "> ");

    await changed("/proj/a.txt");

    expect(banner()).toBeNull();
    expect(view.state.doc.toString()).toBe("> one more");
  });

  it("asks and keeps the text when the file is deleted, and lets go when it is back", async () => {
    const view = await open("keep me");

    disk.delete("/proj/a.txt");
    await changed("/proj/a.txt");
    await waitFor(() => expect(banner()).toBeInTheDocument());
    expect(view.state.doc.toString()).toBe("keep me");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();

    disk.set("/proj/a.txt", "keep me");
    await changed("/proj/a.txt");
    await waitFor(() => expect(banner()).toBeNull());
    expect(screen.queryByText("Unsaved")).toBeNull();
  });

  it("keeps the reason a save failed when the file changes", async () => {
    vi.mocked(api.writeTextFile).mockRejectedValue("file is read-only");
    const view = await open("one");
    type(view, 3, " mine");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("file is read-only");

    await changed("/proj/a.txt");

    expect(screen.getByText("file is read-only")).toBeInTheDocument();
  });

  it("opens a file that was not there once it is", async () => {
    render(pane("/proj/a.txt"));
    await screen.findByText("File moved or removed");

    disk.set("/proj/a.txt", "here now");
    await changed("/proj/a.txt");

    await shown("here now");
  });
});

describe("live refresh in the viewers", () => {
  it("reloads a picture in place, keeping the zoom, and says when it is gone", async () => {
    disk.set("/proj/a.png", "1");
    render(pane("/proj/a.png"));
    const img = () => screen.getByRole("img", { name: "a.png" });
    await waitFor(() => expect(img()).toHaveAttribute("src", "blob:1"));
    await userEvent.click(screen.getByRole("button", { name: "100%" }));

    disk.set("/proj/a.png", "2");
    await changed("/proj/a.png");
    await waitFor(() => expect(img()).toHaveAttribute("src", "blob:2"));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
    expect(screen.getByRole("button", { name: "100%" })).toHaveAttribute("aria-pressed", "true");

    disk.delete("/proj/a.png");
    await changed("/proj/a.png");
    await screen.findByText("File moved or removed");

    disk.set("/proj/a.png", "3");
    await changed("/proj/a.png");
    await waitFor(() => expect(img()).toHaveAttribute("src", "blob:3"));
    expect(screen.getByRole("button", { name: "100%" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps the sheet of a workbook", async () => {
    const workbook = (cell: string) => ({
      sheets: ["One", "Two"].map((name) => ({ name, rows: [[`${name} ${cell}`]], total_rows: 1, truncated: false })),
    });
    vi.mocked(api.readSpreadsheet).mockResolvedValue(workbook("old"));
    render(pane("/proj/a.xlsx"));
    await userEvent.click(await screen.findByRole("tab", { name: "Two" }));

    vi.mocked(api.readSpreadsheet).mockResolvedValue(workbook("new"));
    await changed("/proj/a.xlsx");

    await screen.findByText("Two new");
  });

  const deck = (word: string) =>
    zipSync(
      Object.fromEntries(
        [1, 2].map((n) => [`ppt/slides/slide${n}.xml`, strToU8(`<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>${word} ${n}</a:t></a:r></a:p></p:sld>`)])
      )
    );

  it("keeps the slide over a reload, and for the Pane when it is opened again", async () => {
    vi.mocked(api.readBinaryFile).mockResolvedValue(deck("old"));
    const view = render(pane("/proj/a.pptx"));
    await screen.findByText("old 1");
    await userEvent.click(screen.getByRole("button", { name: "Next slide" }));

    vi.mocked(api.readBinaryFile).mockResolvedValue(deck("new"));
    await changed("/proj/a.pptx");
    await screen.findByText("new 2");

    view.unmount();
    render(pane("/proj/a.pptx"));
    await screen.findByText("new 2");
  });

  it("leaves a video that is playing alone", async () => {
    render(pane("/proj/a.mp4"));
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull());
    fireEvent.play(document.querySelector("video")!);

    await changed("/proj/a.mp4");

    expect(api.authorizeMediaPath).toHaveBeenCalledTimes(1);
    fireEvent.pause(document.querySelector("video")!);
    await changed("/proj/a.mp4");
    await waitFor(() => expect(api.authorizeMediaPath).toHaveBeenCalledTimes(2));
  });
});
