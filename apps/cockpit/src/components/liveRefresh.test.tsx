import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { getSearchQuery, openSearchPanel, SearchQuery, searchPanelOpen, setSearchQuery } from "@codemirror/search";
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
      checkWatches: vi.fn(),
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
  vi.mocked(api.checkWatches).mockResolvedValue(undefined);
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

  it("does not give a row the keyboard back long after a listing that changed nothing", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("option", { name: /^b\.txt/ }));
    await changed("/proj");
    await act(() => new Promise<void>((done) => setTimeout(done, 20)));

    act(() => row("b\\.txt").blur());
    tree.get("/proj")!.push(entry("/proj/a.txt"));
    await changed("/proj");

    await waitFor(() => expect(names()).toContain("/proj/a.txt"));
    expect(document.body).toHaveFocus();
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
const goneBanner = () => screen.queryByText("This file was moved or deleted.");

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
    await waitFor(() => expect(goneBanner()).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Load the new file" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save it again" })).toBeInTheDocument();
    expect(view.state.doc.toString()).toBe("keep me");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();

    disk.set("/proj/a.txt", "keep me");
    await changed("/proj/a.txt");
    await waitFor(() => expect(goneBanner()).toBeNull());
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

  /** The next read of the file, answered when the test says so. */
  const heldRead = () => {
    let answer = (_: TextFile) => {};
    vi.mocked(api.readTextFile).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    return (content: string) => act(async () => answer(textFile(content)));
  };
  /** A save that is on disk, or not, and not yet answered. */
  const heldSave = () => {
    let answer = () => {};
    vi.mocked(api.writeTextFile).mockImplementation(
      (_, content) =>
        new Promise((done) => (answer = () => done({ status: "saved", version: textFile(content).version })))
    );
    return () => act(async () => answer());
  };
  const save = () => userEvent.click(screen.getByRole("button", { name: "Save" }));
  const settled = () => act(() => new Promise<void>((done) => setTimeout(done, 50)));

  it("asks when text was typed while the changed file was being read", async () => {
    const view = await open("one");
    await settled();
    const answer = heldRead();
    await changed("/proj/a.txt");
    type(view, 3, " mine");

    await answer("theirs");

    expect(banner()).toBeInTheDocument();
    expect(view.state.doc.toString()).toBe("one mine");
  });

  it("does not ask about its own save while that is still on the way", async () => {
    const view = await open("one");
    const answer = heldSave();
    type(view, 3, " more");
    await save();
    type(view, 0, "> ");

    disk.set("/proj/a.txt", "one more");
    await changed("/proj/a.txt");
    await settled();
    expect(banner()).toBeNull();

    await answer();
    await settled();
    expect(banner()).toBeNull();
    expect(view.state.doc.toString()).toBe("> one more");
  });

  it("looks after a save at a change that came during it", async () => {
    const view = await open("one");
    const answer = heldSave();
    type(view, 3, " more");
    await save();

    disk.set("/proj/a.txt", "theirs");
    await changed("/proj/a.txt");
    await answer();

    await shown("theirs");
  });

  it("drops an answer read before a save that has ended meanwhile", async () => {
    vi.mocked(api.writeTextFile).mockImplementation(async (path, content) => {
      disk.set(path, content);
      return { status: "saved", version: textFile(content).version };
    });
    const view = await open("one");
    await settled();
    type(view, 3, " more");
    const answer = heldRead();
    await changed("/proj/a.txt");
    await save();
    await screen.findByText("Changes saved");

    // What was there before the save wrote over it.
    await answer("theirs");
    await settled();

    expect(view.state.doc.toString()).toBe("one more");
    expect(banner()).toBeNull();
  });

  it("keeps a restored draft and asks when the file changes", async () => {
    vi.mocked(api.draftLoad).mockResolvedValue({ content: "draft", file_changed: false });
    disk.set("/proj/a.txt", "one");
    render(pane("/proj/a.txt"));
    const view = await shown("draft");
    await settled();

    disk.set("/proj/a.txt", "theirs");
    await changed("/proj/a.txt");

    await waitFor(() => expect(banner()).toBeInTheDocument());
    expect(view.state.doc.toString()).toBe("draft");
    expect(api.draftClear).not.toHaveBeenCalled();
  });

  it("does not lose a key pressed right as a changed file is loaded", async () => {
    const view = await open("one");
    await settled();
    let answer = (_: TextFile) => {};
    vi.mocked(api.readTextFile).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    await changed("/proj/a.txt");

    // Without React's test queue, which would apply everything at once.
    const flag = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    flag.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      answer(textFile("theirs"));
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
      view.dispatch({ changes: { from: 0, insert: "x" } });
      await new Promise((done) => setTimeout(done, 50));
    } finally {
      flag.IS_REACT_ACT_ENVIRONMENT = true;
    }

    expect(view.state.doc.toString()).toContain("x");
    expect(screen.getByText("Unsaved")).toBeInTheDocument();
  });

  it("looks once more at a file that changed before it was watched or loaded", async () => {
    let answer = (_: TextFile) => {};
    vi.mocked(api.readTextFile).mockImplementationOnce(() => new Promise((done) => (answer = done)));
    disk.set("/proj/a.txt", "newer");
    render(pane("/proj/a.txt"));
    await settled();

    await act(async () => answer(textFile("older")));

    await shown("newer");
  });

  it("looks again before it empties a clean editor", async () => {
    const view = await open("a long enough line\n".repeat(20));
    await settled();
    disk.set("/proj/a.txt", "");
    await changed("/proj/a.txt");
    expect(view.state.doc.length).toBeGreaterThan(0);

    disk.set("/proj/a.txt", "a long enough line\n".repeat(21));
    await shown("a long enough line\n".repeat(21));
  });

  it("keeps an open find panel when a hidden editor is loaded again", async () => {
    const view = await open("one");
    await settled();
    act(() => {
      openSearchPanel(view);
      view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "two" })) });
    });

    disk.set("/proj/a.txt", "one two");
    await changed("/proj/a.txt");
    await shown("one two");

    expect(searchPanelOpen(view.state)).toBe(true);
    expect(getSearchQuery(view.state).search).toBe("two");
  });

  // Left inside an editor without the keyboard, the next key froze WebKit.
  it("leaves no selection behind in an editor that is loaded without the keyboard", async () => {
    const view = await open("one");
    await settled();
    view.contentDOM.blur();
    getSelection()!.collapse(view.scrollDOM, 0);

    disk.set("/proj/a.txt", "two");
    await changed("/proj/a.txt");
    await shown("two");

    expect(view.dom.contains(getSelection()!.anchorNode)).toBe(false);
  });

  // WebKit reports the selection of a field in the editor's own panel on the label around it.
  it("keeps the caret in the find field when the file is loaded again", async () => {
    const view = await open("one");
    await settled();
    Object.defineProperty(view.dom, "clientHeight", { configurable: true, value: 500 });
    act(() => void openSearchPanel(view));
    const field = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!;
    field.focus();
    getSelection()!.collapse(field.parentElement, 0);
    expect(field).toHaveFocus();
    const removed = vi.spyOn(getSelection()!, "removeAllRanges");

    disk.set("/proj/a.txt", "two");
    await changed("/proj/a.txt");
    await shown("two");

    expect(removed).not.toHaveBeenCalled();
    expect(field).toHaveFocus();
  });

  it("keeps the caret of the editor when the file is loaded in a window in the background", async () => {
    const view = await open("one");
    await settled();
    Object.defineProperty(view.dom, "clientHeight", { configurable: true, value: 500 });
    view.focus();
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const removed = vi.spyOn(getSelection()!, "removeAllRanges");

    disk.set("/proj/a.txt", "two");
    await changed("/proj/a.txt");
    await shown("two");

    expect(removed).not.toHaveBeenCalled();
    expect(view.dom.contains(getSelection()!.anchorNode)).toBe(true);
  });

  for (const held of [true, false]) {
    it(`gives the keyboard back after "Load the new file" (editor had it: ${held})`, async () => {
      const view = await open("one");
      type(view, 3, " mine");
      if (held) view.focus();
      else view.contentDOM.blur();
      disk.set("/proj/a.txt", "theirs");
      await changed("/proj/a.txt");

      await userEvent.click(await screen.findByRole("button", { name: "Load the new file" }));
      await shown("theirs");

      expect(document.activeElement === view.contentDOM).toBe(held);
    });
  }

  const TOO_BIG = "file exceeds 16 MiB editor limit";
  const unreadable = async () => {
    vi.mocked(api.readTextFile).mockRejectedValue(TOO_BIG);
    await changed("/proj/a.txt");
    await screen.findByText(new RegExp(TOO_BIG), undefined, { timeout: 3000 });
  };

  it("says why a changed file cannot be read, and leaves a clean editor clean", async () => {
    const view = await open("one");
    await settled();

    await unreadable();

    expect(screen.queryByText("Unsaved")).toBeNull();
    expect(goneBanner()).toBeNull();
    expect(banner()).toBeNull();
    expect(screen.queryByRole("button", { name: /Save|Replace|Load|Keep/ })).toBeNull();
    fireEvent.keyDown(view.contentDOM, { key: "s", ctrlKey: true });
    await act(() => new Promise<void>((done) => setTimeout(done, 700)));
    expect(api.writeTextFile).not.toHaveBeenCalled();
    expect(api.draftSave).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe("one");

    vi.mocked(api.readTextFile).mockResolvedValue(textFile("two"));
    await changed("/proj/a.txt");
    await shown("two");
    expect(screen.queryByText(new RegExp(TOO_BIG))).toBeNull();
  });

  it("warns that saving replaces a newer file that cannot be read", async () => {
    vi.mocked(api.writeTextFile).mockResolvedValue({ status: "saved", version: "v2" });
    const view = await open("one");
    type(view, 3, " mine");

    await unreadable();

    expect(screen.getByText(/Saving replaces it with your text/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load the new file" })).toBeNull();
    fireEvent.keyDown(view.contentDOM, { key: "s", ctrlKey: true });
    expect(api.writeTextFile).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Replace it" }));
    expect(api.writeTextFile).toHaveBeenCalledWith("/proj/a.txt", "one mine", "lf", null);
  });

  it("marks the unsaved state so that a narrow header can show it as a dot", async () => {
    const view = await open("one");
    type(view, 3, " mine");

    const status = screen.getByText("Unsaved").closest(".pane-status")!;
    expect(status).toHaveAttribute("data-unsaved", "true");
    expect(status).toHaveAttribute("title", "Unsaved");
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

  const workbook = (names: string[], sheet: string, cell: string) => ({
    sheets: names,
    sheet,
    rows: [["head"], [`${sheet} ${cell}`]],
    total_rows: 2,
    total_columns: 1,
    error: null,
    text_cut: false,
  });

  it("keeps the chosen sheet of a workbook, and shows the first once it is gone", async () => {
    // jsdom has no layout: give the table a height, so that its rows count as in view.
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(280);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
    let names = ["One", "Two"];
    let cell = "old";
    vi.mocked(api.readSpreadsheet).mockImplementation(async (_, name) => {
      const wanted = name ?? names[0];
      return names.includes(wanted)
        ? workbook(names, wanted, cell)
        : { ...workbook(names, wanted, cell), rows: [], error: "This sheet could not be read." };
    });
    render(pane("/proj/a.xlsx"));
    await userEvent.click(await screen.findByRole("tab", { name: "Two" }));
    await screen.findByText("Two old");

    cell = "new";
    await changed("/proj/a.xlsx");
    await screen.findByText("Two new");

    names = ["One", "Three"];
    await changed("/proj/a.xlsx");
    await screen.findByText("One new");
    expect(screen.queryByText("This sheet could not be read.")).toBeNull();
  });

  for (const file of ["a.xlsx", "a.csv"]) {
    it(`keeps the sort and the wrap of a table that changed (${file})`, async () => {
      vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(280);
      vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(800);
      let cells = ["b", "a"];
      const write = () => disk.set("/proj/a.csv", ["n", ...cells].join("\n"));
      write();
      vi.mocked(api.readSpreadsheet).mockImplementation(async () => ({
        ...workbook(["One"], "One", ""),
        rows: [["n"], ...cells.map((cell) => [cell])],
        total_rows: cells.length + 1,
      }));
      render(pane(`/proj/${file}`));
      const column = () => [...document.querySelectorAll("tbody tr[data-index] td:first-of-type")].map((c) => c.textContent);
      await userEvent.click(await screen.findByRole("button", { name: "n" }));
      await userEvent.click(screen.getByRole("button", { name: "Wrap long text" }));
      expect(column()).toEqual(["a", "b"]);

      cells = ["c", "b", "a"];
      write();
      await changed(`/proj/${file}`);

      await waitFor(() => expect(column()).toEqual(["a", "b", "c"]));
      expect(screen.getByRole("button", { name: "Wrap long text" })).toHaveAttribute("aria-pressed", "true");
    });
  }

  it("says that a removed workbook is gone, and shows it again when it is back", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(280);
    let there = true;
    let cell = "old";
    vi.mocked(api.readSpreadsheet).mockImplementation(async () => {
      if (!there) throw GONE;
      return workbook(["One"], "One", cell);
    });
    render(pane("/proj/a.xlsx"));
    await screen.findByText("One old");

    there = false;
    await changed("/proj/a.xlsx");
    await screen.findByText("File moved or removed", undefined, { timeout: 3000 });
    expect(screen.queryByText(GONE)).toBeNull();

    there = true;
    cell = "new";
    await changed("/proj/a.xlsx");
    await screen.findByText("One new", undefined, { timeout: 4000 });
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

  it("reads a file that keeps changing one look at a time", async () => {
    const waiting: ((bytes: Uint8Array<ArrayBuffer>) => void)[] = [];
    vi.mocked(api.readBinaryFile).mockImplementation(() => new Promise((done) => waiting.push(done)));
    render(pane("/proj/a.pptx", { paneId: "q1" }));
    await waitFor(() => expect(waiting).toHaveLength(1));
    waiting[0](deck("first"));
    await screen.findByText("first 1", undefined, { timeout: 5000 });

    for (let i = 0; i < 4; i += 1) await changed("/proj/a.pptx");
    await new Promise((done) => setTimeout(done, 50));
    expect(waiting).toHaveLength(2);

    waiting[1](deck("second"));
    await screen.findByText("second 1");
    await waitFor(() => expect(waiting).toHaveLength(3));
  });

  it("starts reading only once the file is watched, so no change falls between", async () => {
    let watching = (_: boolean) => {};
    vi.mocked(api.watchPath).mockImplementation(() => new Promise((done) => (watching = done)));
    disk.set("/proj/a.png", "1");
    render(pane("/proj/a.png"));
    await waitFor(() => expect(api.watchPath).toHaveBeenCalled());
    expect(api.readBinaryFile).not.toHaveBeenCalled();

    await act(async () => watching(true));
    await waitFor(() => expect(api.readBinaryFile).toHaveBeenCalledTimes(1));
  });

  it("reads once more before it says that a changed file cannot be shown", async () => {
    vi.mocked(api.readBinaryFile).mockResolvedValue(deck("old"));
    render(pane("/proj/a.pptx", { paneId: "q2" }));
    await screen.findByText("old 1", undefined, { timeout: 5000 });

    vi.mocked(api.readBinaryFile).mockResolvedValueOnce(strToU8("half")).mockResolvedValue(deck("new"));
    await changed("/proj/a.pptx");

    await screen.findByText("new 1", undefined, { timeout: 3000 });
  });

  const video = async () => {
    render(pane("/proj/a.mp4"));
    await waitFor(() => expect(document.querySelector("video")).not.toBeNull());
    return () => document.querySelector("video")!;
  };
  const later = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

  it("opens a paused video again only once its file is left alone", async () => {
    await video();
    for (let i = 0; i < 3; i += 1) {
      await changed("/proj/a.mp4");
      await later(400);
    }
    expect(api.authorizeMediaPath).toHaveBeenCalledTimes(1);

    await later(900);
    expect(api.authorizeMediaPath).toHaveBeenCalledTimes(2);
  });

  it("says that a video removed while it played is gone, once it is paused", async () => {
    const element = await video();
    fireEvent.play(element());
    vi.mocked(api.authorizeMediaPath).mockRejectedValue(GONE);
    await changed("/proj/a.mp4");
    await later(1300);
    expect(document.querySelector("video")).not.toBeNull();

    fireEvent.pause(element());
    await screen.findByText("File moved or removed");
  });

  it("leaves a video that is playing alone", async () => {
    const element = await video();
    fireEvent.play(element());

    await changed("/proj/a.mp4");
    await later(1300);

    expect(api.authorizeMediaPath).toHaveBeenCalledTimes(1);
  });
});
