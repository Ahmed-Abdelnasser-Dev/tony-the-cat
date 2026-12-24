import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { language } from "@codemirror/language";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FileExplorerView,
  markDraftDiscarded,
  SystemView,
  TextEditorView,
  WebpageView,
} from "./PaneViews";
import { applyColorProfile } from "../lib/colorProfiles";
import { api, type BrowserNavPayload, type TelemetrySnapshot, type SaveOutcome, type TextFile } from "../types";

function setEditorText(editor: HTMLElement, next: string) {
  const view = EditorView.findFromDOM(editor);
  if (!view) throw new Error("CodeMirror EditorView not found");
  act(() => {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next },
    });
  });
}

// Where the layers cannot be swapped, as on Windows, a covered page is hidden.
vi.mock("../lib/pageLayer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/pageLayer")>()),
  pagesCanGoUnder: () => false,
}));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      listDirEntries: vi.fn(),
      readTextFile: vi.fn(),
      writeTextFile: vi.fn(),
      draftSave: vi.fn().mockResolvedValue(undefined),
      draftLoad: vi.fn().mockResolvedValue(null),
      draftClear: vi.fn().mockResolvedValue(undefined),
      getTonyUsage: vi.fn(),
      browserGetState: vi.fn().mockResolvedValue({ panes: {}, history_by_workspace: {} }),
      browserSavePaneState: vi.fn().mockResolvedValue(undefined),
      browserRecordHistory: vi.fn().mockResolvedValue([]),
      browserShow: vi.fn().mockResolvedValue(undefined),
      browserSetBounds: vi.fn().mockResolvedValue(undefined),
      browserHide: vi.fn().mockResolvedValue(undefined),
      browserHidePane: vi.fn().mockResolvedValue(undefined),
      browserNavigate: vi.fn().mockResolvedValue(undefined),
      browserReload: vi.fn().mockResolvedValue(undefined),
      browserStop: vi.fn().mockResolvedValue(undefined),
      browserGoBack: vi.fn().mockResolvedValue(undefined),
      browserGoForward: vi.fn().mockResolvedValue(undefined),
      browserSetZoom: vi.fn().mockResolvedValue(undefined),
      browserToggleDevtools: vi.fn().mockResolvedValue(true),
      browserFind: vi.fn().mockResolvedValue(undefined),
      browserClearFind: vi.fn().mockResolvedValue(undefined),
      browserProbeLocal: vi.fn().mockResolvedValue(false),
      browserCloseTab: vi.fn().mockResolvedValue(undefined),
      onBrowserNavigated: vi.fn().mockResolvedValue(() => {}),
      onBrowserTabMeta: vi.fn().mockResolvedValue(() => {}),
      onBrowserLoadError: vi.fn().mockResolvedValue(() => {}),
      onBrowserNewTabRequested: vi.fn().mockResolvedValue(() => {}),
      onBrowserFindResult: vi.fn().mockResolvedValue(() => {}),
      openExternalUrl: vi.fn().mockResolvedValue(undefined),
    },
  };
});

const textFile = (content: string, over: Partial<TextFile> = {}): TextFile => ({
  content,
  version: "v1",
  line_ending: "lf",
  mixed_endings: false,
  ...over,
});

describe("PaneViews", () => {
  afterEach(() => {
    cleanup();
  });

  it("FileExplorerView disables Parent folder at / and renders empty folder state", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValueOnce([]);
    render(<FileExplorerView rootDir="/" onOpenFile={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Parent folder" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh folder" })).toBeInTheDocument();
    expect(await screen.findByText("This folder is empty.")).toBeInTheDocument();
  });

  it("FileExplorerView ignores a slow listing of a folder the user already left", async () => {
    const file = (name: string) => [
      { name, path: `/r/${name}`, is_dir: false, size_bytes: 1, modified_ms: null, is_hidden: false },
    ];
    let finishSlow!: (entries: ReturnType<typeof file>) => void;
    vi.mocked(api.listDirEntries).mockImplementation((dir) =>
      dir === "/r/slow"
        ? new Promise((resolve) => (finishSlow = resolve))
        : Promise.resolve(file("current.txt"))
    );
    const { rerender } = render(<FileExplorerView rootDir="/r/slow" onOpenFile={vi.fn()} />);
    rerender(<FileExplorerView rootDir="/r/fast" onOpenFile={vi.fn()} />);
    await screen.findByText("current.txt");

    await act(async () => finishSlow(file("stale.txt")));
    expect(screen.queryByText("stale.txt")).toBeNull();
    expect(screen.getByText("current.txt")).toBeInTheDocument();
  });

  it("FileExplorerView disables Parent folder at a Windows drive root and UNC share root", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValue([]);
    const { unmount } = render(<FileExplorerView rootDir={"C:\\"} onOpenFile={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Parent folder" })).toBeDisabled();
    unmount();

    render(<FileExplorerView rootDir={"\\\\srv\\share"} onOpenFile={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Parent folder" })).toBeDisabled();
  });

  it("FileExplorerView goes up from a Windows path to the drive root", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockResolvedValue([]);
    render(<FileExplorerView rootDir={"C:\\Users"} onOpenFile={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Parent folder" }));
    expect(api.listDirEntries).toHaveBeenLastCalledWith("C:\\", false);
    expect(screen.getByRole("button", { name: "Parent folder" })).toBeDisabled();
  });

  describe("TextEditorView drafts", () => {
    beforeEach(() => {
      vi.mocked(api.draftSave).mockClear();
      vi.mocked(api.draftClear).mockClear();
      vi.mocked(api.draftLoad).mockReset().mockResolvedValue(null);
    });

    it("restores draft as unsaved", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "b", file_changed: false });
      render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      const editor = await screen.findByRole("textbox", { name: "File editor" });
      await waitFor(() => expect(editor).toHaveTextContent("b"));
      // One text beside the Save button: there is room for no more in a narrow session.
      expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();
      expect(screen.queryByText("Unsaved")).toBeNull();
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
      expect(api.draftLoad).toHaveBeenCalledWith("ws1", "/tmp/n.md");
    });

    it("shows file-changed warning", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "b", file_changed: true });
      render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      expect(await screen.findByText(/file changed or was deleted on disk/)).toBeInTheDocument();
    });

    it("clears a draft equal to the file", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "a", file_changed: false });
      render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      const editor = await screen.findByRole("textbox", { name: "File editor" });
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      await waitFor(() => expect(api.draftClear).toHaveBeenCalledWith("ws1", "/tmp/n.md"));
      expect(screen.queryByText("Unsaved")).toBeNull();
    });

    it("flushes draft on unmount while dirty", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      const { unmount } = render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      const editor = await screen.findByRole("textbox", { name: "File editor" });
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      setEditorText(editor, "axyz");
      unmount();
      expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "axyz", "v1");
    });

    it("save clears draft", async () => {
      const user = userEvent.setup();
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "saved", version: "v2" });
      render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      const editor = await screen.findByRole("textbox", { name: "File editor" });
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      setEditorText(editor, "ab");
      await user.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.draftClear).toHaveBeenCalledWith("ws1", "/tmp/n.md"));
    });
  });

  describe("TextEditorView safe saving", () => {
    const ctrlS = (el: HTMLElement) => fireEvent.keyDown(el, { key: "s", ctrlKey: true });
    const openEditor = async () => {
      render(<TextEditorView workspaceId="ws1" filePath="/tmp/n.md" />);
      return await screen.findByRole("textbox", { name: "File editor" });
    };

    beforeEach(() => {
      vi.mocked(api.readTextFile).mockReset();
      vi.mocked(api.writeTextFile).mockReset();
      vi.mocked(api.draftSave).mockClear();
      vi.mocked(api.draftClear).mockClear();
      vi.mocked(api.draftLoad).mockReset().mockResolvedValue(null);
    });

    it("never saves a file that failed to load", async () => {
      vi.mocked(api.readTextFile).mockRejectedValueOnce("file is not valid UTF-8 text");
      const editor = await openEditor();
      await screen.findByText("file is not valid UTF-8 text");
      expect(editor).toHaveAttribute("aria-readonly", "true");
      ctrlS(editor);
      expect(api.writeTextFile).not.toHaveBeenCalled();
    });

    it("never saves a file that is still loading", async () => {
      vi.mocked(api.readTextFile).mockReturnValueOnce(new Promise(() => {}));
      const editor = await openEditor();
      expect(editor).toHaveAttribute("aria-readonly", "true");
      ctrlS(editor);
      expect(api.writeTextFile).not.toHaveBeenCalled();
    });

    it("saves with the file's line ending and the version it last saw", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a", { line_ending: "crlf" }));
      vi.mocked(api.writeTextFile).mockResolvedValue({ status: "saved", version: "v2" });
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      setEditorText(editor, "ab");
      ctrlS(editor);
      await screen.findByText("Changes saved");
      setEditorText(editor, "abc");
      ctrlS(editor);
      await waitFor(() => expect(api.writeTextFile).toHaveBeenCalledTimes(2));
      expect(vi.mocked(api.writeTextFile).mock.calls).toEqual([
        ["/tmp/n.md", "ab", "crlf", "v1"],
        ["/tmp/n.md", "abc", "crlf", "v2"],
      ]);
    });

    it("sends one save for a double Ctrl+S", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.writeTextFile).mockResolvedValue({ status: "saved", version: "v2" });
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      act(() => {
        ctrlS(editor);
        ctrlS(editor);
      });
      await screen.findByText("Changes saved");
      expect(api.writeTextFile).toHaveBeenCalledTimes(1);
    });

    const openWithConflict = async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "conflict" });
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      setEditorText(editor, "mine");
      ctrlS(editor);
      expect(
        await screen.findByText("This file changed or was deleted on disk since you opened it.")
      ).toBeInTheDocument();
      return editor;
    };

    it("keeps the text unsaved when the file changed on disk, and can overwrite", async () => {
      const user = userEvent.setup();
      const editor = await openWithConflict();
      expect(editor).toHaveTextContent("mine");
      expect(screen.getByText("Unsaved")).toBeInTheDocument();
      expect(api.draftClear).not.toHaveBeenCalled();

      vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "saved", version: "v3" });
      await user.click(screen.getByRole("button", { name: "Keep mine" }));
      expect(api.writeTextFile).toHaveBeenLastCalledWith("/tmp/n.md", "mine", "lf", null);
      await screen.findByText("Changes saved");
      expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    });

    it("can reload the changed file instead", async () => {
      const user = userEvent.setup();
      const editor = await openWithConflict();
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("agent edit", { version: "v9" }));
      await user.click(screen.getByRole("button", { name: "Load the new file" }));
      await waitFor(() => expect(editor).toHaveTextContent("agent edit"));
      expect(screen.queryByText("Unsaved")).toBeNull();
      expect(api.draftClear).toHaveBeenCalledWith("ws1", "/tmp/n.md");
    });

    it("keeps the user's text when reloading fails", async () => {
      const user = userEvent.setup();
      const editor = await openWithConflict();
      vi.mocked(api.readTextFile).mockRejectedValueOnce("No such file");
      await user.click(screen.getByRole("button", { name: "Load the new file" }));
      await screen.findByText("No such file");
      expect(editor).toHaveTextContent("mine");
      expect(screen.getByRole("button", { name: "Keep mine" })).toBeInTheDocument();
    });

    it("asks before the first save of a restored draft whose file changed", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("theirs"));
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "mine", file_changed: true });
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("mine"));
      expect(screen.getByRole("button", { name: "Keep mine" })).toBeInTheDocument();
      ctrlS(editor);
      expect(api.writeTextFile).not.toHaveBeenCalled();
      // The draft must keep saying that it started from an older version.
      await waitFor(() =>
        expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "mine", null)
      );
    });

    it("restores the draft of a deleted file and can recreate it", async () => {
      const user = userEvent.setup();
      vi.mocked(api.readTextFile).mockRejectedValueOnce("No such file or directory (os error 2)");
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "mine", file_changed: true });
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("mine"));
      expect(screen.getByText("This file was moved or deleted.")).toBeInTheDocument();
      expect(screen.queryByText(/os error/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Load the new file" })).toBeNull();
      expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();

      vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "saved", version: "v2" });
      await user.click(screen.getByRole("button", { name: "Save it again" }));
      expect(api.writeTextFile).toHaveBeenCalledWith("/tmp/n.md", "mine", "lf", null);
      await waitFor(() => expect(screen.queryByText("This file was moved or deleted.")).toBeNull());
    });

    it("stays read-only when the file cannot be read and has no draft", async () => {
      vi.mocked(api.readTextFile).mockRejectedValueOnce("No such file");
      const editor = await openEditor();
      await screen.findByText("No such file");
      expect(editor).toHaveAttribute("aria-readonly", "true");
      expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    });

    it("warns that saving unifies mixed line endings", async () => {
      vi.mocked(api.readTextFile).mockResolvedValueOnce(
        textFile("a\nb", { line_ending: "crlf", mixed_endings: true })
      );
      await openEditor();
      expect(
        await screen.findByText("Mixed line endings. Saving will use CRLF throughout.")
      ).toBeInTheDocument();
    });

    it("keeps text typed during a save marked unsaved", async () => {
      let finish!: (o: SaveOutcome) => void;
      vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("a"));
      vi.mocked(api.writeTextFile).mockReturnValueOnce(new Promise((r) => (finish = r)));
      const editor = await openEditor();
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      setEditorText(editor, "ab");
      ctrlS(editor);
      setEditorText(editor, "abc");
      await act(async () => finish({ status: "saved", version: "v2" }));
      expect(screen.getByText("Unsaved")).toBeInTheDocument();
    });
  });

  describe("TextEditorView without a copy of the text per key", () => {
    beforeEach(() => {
      vi.mocked(api.readTextFile).mockReset().mockResolvedValue(textFile("a"));
      vi.mocked(api.writeTextFile).mockReset().mockResolvedValue({ status: "saved", version: "v2" });
      vi.mocked(api.draftSave).mockClear();
      vi.mocked(api.draftClear).mockClear();
      vi.mocked(api.draftLoad).mockReset().mockResolvedValue(null);
    });

    const open = async (props: Partial<React.ComponentProps<typeof TextEditorView>> = {}) => {
      const element = (over: typeof props) => (
        <TextEditorView workspaceId="ws1" filePath="/tmp/n.md" {...props} {...over} />
      );
      const view = render(element({}));
      const editor = await screen.findByRole("textbox", { name: "File editor" });
      await waitFor(() => expect(editor).toHaveTextContent("a"));
      return { ...view, editor, change: (over: typeof props) => view.rerender(element(over)) };
    };
    const type = (editor: HTMLElement, insert: string) =>
      act(() => {
        const view = EditorView.findFromDOM(editor)!;
        view.dispatch({ changes: { from: view.state.doc.length, insert }, userEvent: "input.paste" });
      });
    const preview = (text: string) => <p data-testid="preview">{text}</p>;

    it("does not copy the text while typing", async () => {
      const { editor } = await open();
      type(editor, "b");
      const doc = EditorView.findFromDOM(editor)!.state.doc;
      const copies = vi.spyOn(Object.getPrototypeOf(doc), "toString");
      type(editor, "c");
      expect(copies).not.toHaveBeenCalled();
      copies.mockRestore();
    });

    it("writes the draft once typing pauses, and clears it after undo back to the saved text", async () => {
      const { editor } = await open();
      type(editor, "b");
      type(editor, "c");
      await waitFor(() => expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "abc", "v1"));
      expect(api.draftSave).toHaveBeenCalledTimes(1);
      const view = EditorView.findFromDOM(editor)!;
      act(() => void undo(view));
      act(() => void undo(view));
      expect(screen.queryByText("Unsaved")).toBeNull();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
      await waitFor(() => expect(api.draftClear).toHaveBeenCalledWith("ws1", "/tmp/n.md"));
    });

    it("saves what was typed just before", async () => {
      const { editor } = await open();
      act(() => {
        type(editor, "b");
        fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
      });
      expect(api.writeTextFile).toHaveBeenCalledWith("/tmp/n.md", "ab", "lf", "v1");
      await screen.findByText("Changes saved");
      expect(screen.queryByText("Unsaved")).toBeNull();
    });

    it("keeps what was typed just before closing", async () => {
      const { editor, unmount } = await open();
      act(() => {
        type(editor, "b");
        unmount();
      });
      expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "ab", "v1");
    });

    it("keeps what was typed just before a project switch", async () => {
      const { editor, change } = await open();
      act(() => {
        type(editor, "b");
        change({ workspaceId: "ws2", filePath: "/tmp/other.md" });
      });
      expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "ab", "v1");
      expect(api.draftSave).not.toHaveBeenCalledWith("ws2", expect.anything(), "ab", expect.anything());
    });

    it("shows what was typed just before in the preview, and keeps it when going back", async () => {
      const { editor, change, unmount } = await open();
      act(() => {
        type(editor, "b");
        change({ preview });
      });
      expect(await screen.findByTestId("preview")).toHaveTextContent("ab");
      expect(screen.getByText("Unsaved")).toBeInTheDocument();
      change({ preview: undefined });
      const back = await screen.findByRole("textbox", { name: "File editor" });
      expect(back).toHaveTextContent("ab");
      type(back, "c");
      unmount();
      expect(api.draftSave).toHaveBeenLastCalledWith("ws1", "/tmp/n.md", "abc", "v1");
    });

    it.each([
      ["a clean file", ""],
      ["edited text", "b"],
    ])("stays saved when a character is typed and deleted while %s is written", async (_, edit) => {
      let finish!: (o: SaveOutcome) => void;
      vi.mocked(api.writeTextFile).mockReturnValueOnce(new Promise((r) => (finish = r)));
      const { editor } = await open();
      if (edit) type(editor, edit);
      fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
      type(editor, "c");
      act(() => {
        const view = EditorView.findFromDOM(editor)!;
        view.dispatch({ changes: { from: view.state.doc.length - 1, to: view.state.doc.length }, userEvent: "delete" });
      });
      await act(async () => finish({ status: "saved", version: "v2" }));
      expect(screen.queryByText("Unsaved")).toBeNull();
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    });

    const pause = () => act(() => new Promise((r) => setTimeout(r, 700)));

    it("writes no draft when the text is discarded while one is still waiting", async () => {
      const { editor, unmount } = await open();
      type(editor, "b");
      markDraftDiscarded("ws1", "/tmp/n.md", true);
      unmount();
      await pause();
      expect(api.draftSave).not.toHaveBeenCalled();
    });

    it("writes the draft once when closed while one is still waiting", async () => {
      const { editor, unmount } = await open();
      type(editor, "b");
      unmount();
      await pause();
      expect(api.draftSave).toHaveBeenCalledTimes(1);
      expect(api.draftSave).toHaveBeenCalledWith("ws1", "/tmp/n.md", "ab", "v1");
    });

    it("says that a large file is plain text, also once a paste makes it large", async () => {
      const note = "Large file: plain text";
      const { editor } = await open({ filePath: "/tmp/n.ts" });
      expect(screen.queryByText(note)).toBeNull();
      // One line: without a layout the editor takes itself for hidden and would draw every line.
      type(editor, "x".repeat(1_000_000));
      expect(await screen.findByText(note)).toBeInTheDocument();
      const view = EditorView.findFromDOM(editor)!;
      await waitFor(() => expect(view.state.facet(language)).toBeNull());
      act(() => void undo(view));
      await waitFor(() => expect(screen.queryByText(note)).toBeNull());
      await waitFor(() => expect(view.state.facet(language)?.name).toBe("typescript"));
    });

    it("has no plain text note for a large file that is never highlighted", async () => {
      vi.mocked(api.readTextFile).mockResolvedValue(textFile("a\n".repeat(600_000)));
      await open({ filePath: "/tmp/n.txt" });
      await pause();
      expect(screen.queryByText("Large file: plain text")).toBeNull();
    });

    it("saves from the preview", async () => {
      const { editor, change } = await open();
      type(editor, "b");
      change({ preview });
      fireEvent.keyDown(screen.getByTestId("preview"), { key: "s", ctrlKey: true });
      expect(api.writeTextFile).toHaveBeenCalledWith("/tmp/n.md", "ab", "lf", "v1");
      await screen.findByText("Changes saved");
      expect(screen.queryByText("Unsaved")).toBeNull();
    });

    it("loads the file again over typed text, also when it has not changed on disk", async () => {
      const user = userEvent.setup();
      vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "conflict" });
      const { editor } = await open();
      type(editor, "b");
      fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
      await user.click(await screen.findByRole("button", { name: "Load the new file" }));
      await waitFor(() => expect(EditorView.findFromDOM(editor)!.state.doc.toString()).toBe("a"));
      expect(screen.queryByText("Unsaved")).toBeNull();
    });
  });

  it("TextEditorView exposes aria-label, tracks dirty edits, toggles word wrap, preserves unsaved text on live theme switches, and resets dirty on Save", async () => {
    const user = userEvent.setup();
    const onDirtyChange = vi.fn();
    vi.mocked(api.readTextFile).mockResolvedValueOnce(textFile("initial"));
    vi.mocked(api.writeTextFile).mockResolvedValueOnce({ status: "saved", version: "v2" });

    render(<TextEditorView workspaceId="ws1" filePath="/tmp/note.md" onDirtyChange={onDirtyChange} />);
    const editor = await screen.findByRole("textbox", { name: "File editor" });
    await waitFor(() => expect(editor).toHaveTextContent("initial"));

    const hostBefore = screen.getByTestId("cm-editor-host");
    expect(hostBefore).toHaveAttribute("data-word-wrap", "false");

    setEditorText(editor, "initial edited");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Toggle word wrap without losing edits or remounting.
    await user.click(screen.getByRole("button", { name: "Toggle word wrap" }));
    expect(screen.getByTestId("cm-editor-host")).toBe(hostBefore);
    expect(hostBefore).toHaveAttribute("data-word-wrap", "true");
    expect(editor).toHaveTextContent("initial edited");

    // Live theme/profile switching must not remount the editor or lose unsaved edits.
    act(() => {
      applyColorProfile("cheeseburger");
      document.documentElement.classList.add("light");
    });
    expect(screen.getByTestId("cm-editor-host")).toBe(hostBefore);
    expect(editor).toHaveTextContent("initial edited");
    act(() => {
      applyColorProfile("tony");
      document.documentElement.classList.remove("light");
    });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
    expect(screen.getByText("Changes saved")).toBeInTheDocument();
  });

  it("compact system pane renders 3 semi-circle gauges, N/A for unavailable GPU, and Full monitor button without Docker or project lists", async () => {
    const onOpenUsage = vi.fn();
    vi.mocked(api.getTonyUsage).mockClear();
    const container = { id: "c1", name: "shop-db", image: "postgres", status: "Up", state: "running", ports: "" };
    const telemetry: TelemetrySnapshot = {
      cpu_percent: 34,
      ram_used_bytes: 16 * 1024 * 1024 * 1024,
      ram_total_bytes: 32 * 1024 * 1024 * 1024,
      gpu: { status: "unavailable" },
      net_rx_bytes_per_sec: 0,
      net_tx_bytes_per_sec: 0,
      docker: { status: "running", running_count: 1, total_count: 1, containers: [container] },
      top_processes: [],
    };
    vi.spyOn(api, "getTelemetry").mockResolvedValue(telemetry);

    render(<SystemView workspaceId="ws-2" onOpenUsage={onOpenUsage} />);

    expect(await screen.findByLabelText("Whole PC usage")).toBeInTheDocument();
    const meters = screen.getAllByRole("meter");
    expect(meters.map((m) => m.getAttribute("aria-label"))).toEqual([
      "Processor",
      "Memory",
      "Graphics",
    ]);
    expect(meters[0]).toHaveAttribute("aria-valuenow", "34");
    expect(meters[1]).toHaveAttribute("aria-valuenow", "50");
    expect(meters[2]).toHaveAttribute("data-unavailable", "true");
    expect(meters[2]).toHaveTextContent("N/A");

    // Compact pane omits bulky Docker container and project session lists and skips getTonyUsage polling.
    expect(screen.queryByText("Docker containers")).not.toBeInTheDocument();
    expect(screen.queryByText("shop-db")).not.toBeInTheDocument();
    expect(screen.queryByText("This project")).not.toBeInTheDocument();
    expect(api.getTonyUsage).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Full monitor" }));
    expect(onOpenUsage).toHaveBeenCalledTimes(1);
  });

  it("compact system pane renders available GPU utilization", async () => {
    const telemetry: TelemetrySnapshot = {
      cpu_percent: 92,
      ram_used_bytes: 8 * 1024 * 1024 * 1024,
      ram_total_bytes: 32 * 1024 * 1024 * 1024,
      gpu: { status: "available", name: "RTX 4090", util_percent: 48, vram_used_mb: 2048, vram_total_mb: 24576 },
      net_rx_bytes_per_sec: 0,
      net_tx_bytes_per_sec: 0,
      docker: { status: "off" },
      top_processes: [],
    };
    vi.spyOn(api, "getTelemetry").mockResolvedValue(telemetry);

    render(<SystemView workspaceId="ws-2" onOpenUsage={() => {}} />);

    const gpuMeter = await screen.findByRole("meter", { name: "Graphics" });
    expect(gpuMeter).toHaveAttribute("aria-valuenow", "48");
    expect(gpuMeter).not.toHaveAttribute("data-unavailable", "true");
    expect(gpuMeter).toHaveTextContent("48%");
    expect(screen.getByRole("meter", { name: "Processor" })).toHaveAttribute("data-high", "true");
  });

  it("the path starts at the project, and is whole outside of it", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValue([
      { name: "src", path: "/home/me/shop/src", is_dir: true, size_bytes: 0, modified_ms: null, is_hidden: false },
    ]);
    render(<FileExplorerView rootDir="/home/me/shop" onOpenFile={() => {}} />);
    await userEvent.dblClick(await screen.findByRole("option", { name: "src" }));
    const nav = screen.getByRole("navigation", { name: "Folder path" });
    expect(nav).toHaveTextContent("shop/src");
    await userEvent.click(screen.getByRole("button", { name: "Parent folder" }));
    await userEvent.click(screen.getByRole("button", { name: "Parent folder" }));
    expect(nav).toHaveAttribute("title", "/home/me");
    expect(nav).toHaveTextContent("/home/me");
  });

  describe("WebpageView (native browser webview)", () => {
    const rect = { x: 40, y: 80, left: 40, top: 80, width: 600, height: 400, right: 640, bottom: 480 };

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
        ...rect,
        toJSON: () => rect,
      } as DOMRect);
    });

    afterEach(() => {
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore();
      vi.clearAllMocks();
    });

    it("shows the pane's native webview over its placeholder at the initial URL", async () => {
      render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);

      await waitFor(() => {
        expect(api.browserShow).toHaveBeenCalledWith(
          "pane-7",
          expect.any(String),
          "http://localhost:5173",
          {
            x: 40,
            y: 80,
            width: 600,
            height: 400,
          }
        );
      });
    });

    it("hides the webview while a modal dialog or menu covers the Cockpit, and on unmount", async () => {
      const { unmount } = render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

      const dialog = document.createElement("div");
      dialog.setAttribute("aria-modal", "true");
      document.body.appendChild(dialog);
      await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-7", tabId, true));

      dialog.remove();
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(2));

      vi.mocked(api.browserHide).mockClear();
      unmount();
      await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-7", tabId, false));
    });

    it("counts as hidden when it goes away while something covers it", async () => {
      const { unmount } = render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      const dialog = document.createElement("div");
      dialog.setAttribute("aria-modal", "true");
      document.body.appendChild(dialog);
      await waitFor(() => expect(api.browserHide).toHaveBeenLastCalledWith("pane-7", expect.any(String), true));
      // Scrolled out of view behind the dialog.
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue({
        ...rect, width: 0, right: rect.left, toJSON: () => rect,
      } as DOMRect);
      window.dispatchEvent(new Event("resize"));
      await waitFor(() => expect(api.browserHide).toHaveBeenLastCalledWith("pane-7", expect.any(String), false));
      expect(api.browserHide).toHaveBeenCalledTimes(2);
      dialog.remove();
      unmount();
    });

    it("is not measured again for terminal output, but follows every other change", async () => {
      const pane = document.createElement("div");
      pane.innerHTML = `<div class="xterm"><div></div></div>`;
      document.body.appendChild(pane);
      const frames = () => act(() => new Promise<void>((r) => setTimeout(r, 50)));
      render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      await frames();
      const measure = vi.mocked(HTMLElement.prototype.getBoundingClientRect);

      measure.mockClear();
      pane.querySelector(".xterm > div")!.append(document.createElement("span"));
      await frames();
      expect(measure).not.toHaveBeenCalled();

      let x = 40;
      const moves = async (change: () => void) => {
        x += 10;
        measure.mockReturnValue({ ...rect, x, left: x, toJSON: () => rect } as DOMRect);
        change();
        await waitFor(() =>
          expect(api.browserSetBounds).toHaveBeenLastCalledWith(
            "pane-7",
            expect.any(String),
            expect.objectContaining({ x })
          )
        );
      };
      await moves(() => pane.setAttribute("style", "width: 10px"));
      await moves(() => window.dispatchEvent(new Event("resize")));

      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      document.body.appendChild(menu);
      await waitFor(() => expect(api.browserHide).toHaveBeenCalled());
      menu.remove();
      pane.remove();
    });

    it("hides the webview and renders a styled placeholder notice while layout is interacting", async () => {
      render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

      const canvas = document.createElement("div");
      canvas.setAttribute("data-layout-interacting", "true");
      document.body.appendChild(canvas);

      await waitFor(() => expect(api.browserHide).toHaveBeenCalledWith("pane-7", tabId, true));
      const host = screen.getByTestId("browser-host");
      expect(host).toHaveTextContent("Adjusting layout...");
      expect(host).toHaveTextContent("http://localhost:5173");

      canvas.remove();
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(2));
      expect(screen.queryByText("Adjusting layout...")).not.toBeInTheDocument();
    });

    it("blocks unsafe schemes with an accessible alert", async () => {
      const user = userEvent.setup();
      render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);

      const urlInput = screen.getByRole("textbox", { name: "Address" });
      await user.clear(urlInput);
      await user.type(urlInput, "javascript:alert(1){Enter}");

      expect(screen.getByRole("alert")).toHaveTextContent(/Only http:\/\/ or https:\/\/ URLs/i);
      expect(api.browserNavigate).not.toHaveBeenCalled();
    });

    it("navigates the webview to normalized URLs and drives back, forward, reload and external open", async () => {
      const user = userEvent.setup();
      const onNavigate = vi.fn();
      let emit: ((p: BrowserNavPayload) => void) | undefined;
      vi.mocked(api.onBrowserNavigated).mockImplementation(async (handler) => {
        emit = handler;
        return () => {};
      });
      render(
        <WebpageView paneId="pane-7" initialUrl="http://localhost:5173" onNavigate={onNavigate} />
      );
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

      const urlInput = screen.getByRole("textbox", { name: "Address" });
      await user.clear(urlInput);
      await user.type(urlInput, "github.com{Enter}");
      expect(api.browserNavigate).toHaveBeenCalledWith("pane-7", tabId, "https://github.com");
      expect(onNavigate).toHaveBeenCalledWith("https://github.com");

      act(() =>
        emit?.({
          pane_id: "pane-7",
          tab_id: tabId,
          url: "https://github.com",
          loading: false,
          can_go_back: true,
          can_go_forward: true,
          progress: 1,
        })
      );

      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(api.browserGoBack).toHaveBeenCalledWith("pane-7", tabId);
      await user.click(screen.getByRole("button", { name: "Forward" }));
      expect(api.browserGoForward).toHaveBeenCalledWith("pane-7", tabId);
      await user.click(screen.getByRole("button", { name: "Reload page" }));
      expect(api.browserReload).toHaveBeenCalledWith("pane-7", tabId);

      await user.click(screen.getByRole("button", { name: "Page tools" }));
      await user.click(screen.getByRole("menuitem", { name: "Open in your browser" }));
      expect(api.openExternalUrl).toHaveBeenCalledWith("https://github.com");
    });

    it("follows in-page navigation reported by its own webview only", async () => {
      let emit: ((p: BrowserNavPayload) => void) | undefined;
      vi.mocked(api.onBrowserNavigated).mockImplementation(async (handler) => {
        emit = handler;
        return () => {};
      });
      render(<WebpageView paneId="pane-7" initialUrl="http://localhost:5173" />);
      await waitFor(() => expect(emit).toBeDefined());
      await waitFor(() => expect(api.browserShow).toHaveBeenCalledTimes(1));
      const tabId = vi.mocked(api.browserShow).mock.calls[0][1];

      act(() =>
        emit!({
          pane_id: "other",
          tab_id: tabId,
          url: "https://example.com/",
          loading: false,
          can_go_back: false,
          can_go_forward: false,
          progress: 1,
        })
      );
      expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("http://localhost:5173");

      act(() =>
        emit!({
          pane_id: "pane-7",
          tab_id: tabId,
          url: "http://localhost:5173/about",
          loading: false,
          can_go_back: true,
          can_go_forward: false,
          progress: 1,
        })
      );
      expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue(
        "http://localhost:5173/about"
      );
    });
  });
});
