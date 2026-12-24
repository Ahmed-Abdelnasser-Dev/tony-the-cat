import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileExplorerView } from "./FileExplorerView";
import { clearFileClipboard } from "../lib/fileClipboard";
import { recallFolder, rememberFolder, resetExplorerSettings } from "../lib/explorerSettings";
import { resetFileJobs, startJob } from "../lib/fileJobs";
import { resetThumbnails } from "../lib/thumbnails";
import { closeNews, getNews } from "../lib/news";
import { api, type DirEntryItem, type FileJobEvent } from "../types";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      listDirEntries: vi.fn(),
      createFile: vi.fn(),
      createDir: vi.fn(),
      renamePath: vi.fn(),
      startFileJob: vi.fn(),
      onFileJob: vi.fn(),
      openPathDefault: vi.fn(),
      revealPath: vi.fn(),
      thumbnail: vi.fn(),
    },
  };
});

const entry = (
  name: string,
  opts: Partial<DirEntryItem> & { dir?: string } = {}
): DirEntryItem => {
  const dir = opts.dir ?? "/proj";
  return {
    name,
    path: opts.path ?? `${dir}/${name}`,
    is_dir: opts.is_dir ?? false,
    size_bytes: opts.size_bytes ?? 120,
    modified_ms: opts.modified_ms ?? 1700000000000,
    is_hidden: opts.is_hidden ?? false,
  };
};

let emit: (event: FileJobEvent) => void;

const ended = (over: Partial<FileJobEvent>): FileJobEvent => ({
  id: "job",
  kind: "copy",
  state: "done",
  current: null,
  items_done: 1,
  items_total: 1,
  bytes_done: 0,
  bytes_total: 0,
  results: [],
  error: null,
  ...over,
});

describe("FileExplorerView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearFileClipboard();
    resetFileJobs();
    closeNews();
    localStorage.clear();
    resetExplorerSettings();
    resetThumbnails();
    vi.mocked(api.thumbnail).mockReturnValue(new Promise(() => {}));
    vi.mocked(api.startFileJob).mockResolvedValue("job");
    vi.mocked(api.onFileJob).mockImplementation(async (handler) => {
      emit = handler;
      return () => {};
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("selects on single-click and opens on double-click", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    vi.mocked(api.listDirEntries).mockImplementation(async (dir) => {
      if (dir === "/proj") {
        return [entry("src", { is_dir: true }), entry("main.ts")];
      }
      return [entry("app.tsx", { dir: "/proj/src" })];
    });

    render(<FileExplorerView rootDir="/proj" onOpenFile={onOpenFile} />);
    const fileRow = await screen.findByRole("option", { name: /main\.ts/ });

    await user.click(fileRow);
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(fileRow).toHaveAttribute("data-selected", "true");

    await user.dblClick(fileRow);
    expect(onOpenFile).toHaveBeenCalledWith("/proj/main.ts");

    const dirRow = screen.getByRole("option", { name: /src/ });
    await user.dblClick(dirRow);
    expect(await screen.findByRole("option", { name: /app\.tsx/ })).toBeInTheDocument();
  });

  it("supports Ctrl+Click, Shift+Click, and Ctrl+A multi-select", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockResolvedValue([
      entry("a.ts"),
      entry("b.png"),
      entry("c.pdf"),
    ]);

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    const a = await screen.findByRole("option", { name: /a\.ts/ });
    const b = screen.getByRole("option", { name: /b\.png/ });
    const c = screen.getByRole("option", { name: /c\.pdf/ });

    await user.click(a);
    fireEvent.click(c, { ctrlKey: true });
    expect(a).toHaveAttribute("data-selected", "true");
    expect(b).not.toHaveAttribute("data-selected");
    expect(c).toHaveAttribute("data-selected", "true");

    await user.click(a);
    fireEvent.click(c, { shiftKey: true });
    expect(a).toHaveAttribute("data-selected", "true");
    expect(b).toHaveAttribute("data-selected", "true");
    expect(c).toHaveAttribute("data-selected", "true");

    await user.click(a);
    expect(b).not.toHaveAttribute("data-selected");
    fireEvent.keyDown(a, { key: "a", ctrlKey: true });
    expect(a).toHaveAttribute("data-selected", "true");
    expect(b).toHaveAttribute("data-selected", "true");
    expect(c).toHaveAttribute("data-selected", "true");
  });

  it("toggles hidden files and marks hidden rows", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockImplementation(async (_dir, includeHidden) =>
      includeHidden
        ? [entry(".env", { is_hidden: true }), entry("README.md")]
        : [entry("README.md")]
    );

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /README\.md/ });
    expect(api.listDirEntries).toHaveBeenCalledWith("/proj", false);
    expect(screen.queryByRole("option", { name: /\.env/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show hidden files" }));
    const envRow = await screen.findByRole("option", { name: /\.env/ });
    expect(api.listDirEntries).toHaveBeenLastCalledWith("/proj", true);
    expect(envRow).toHaveAttribute("data-hidden", "true");
  });

  it("navigates with breadcrumbs, Back, Forward, and Home", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockImplementation(async (dir) => {
      if (dir === "/proj") return [entry("src", { is_dir: true })];
      if (dir === "/proj/src") return [entry("lib", { is_dir: true, dir: "/proj/src" })];
      if (dir === "/proj/src/lib") return [entry("util.ts", { dir: "/proj/src/lib" })];
      return [];
    });

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await user.dblClick(await screen.findByRole("option", { name: /src/ }));
    await user.dblClick(await screen.findByRole("option", { name: /lib/ }));
    await screen.findByRole("option", { name: /util\.ts/ });

    const nav = screen.getByRole("navigation", { name: "Folder path" });
    await user.click(within(nav).getByRole("button", { name: "src" }));
    expect(await screen.findByRole("option", { name: /lib/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("option", { name: /util\.ts/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Forward" }));
    expect(await screen.findByRole("option", { name: /lib/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Project root" }));
    expect(await screen.findByRole("option", { name: /src/ })).toBeInTheDocument();
  });

  it("drops stale out-of-order directory listings", async () => {
    const user = userEvent.setup();
    let resolveSlow!: (items: DirEntryItem[]) => void;
    vi.mocked(api.listDirEntries).mockImplementation((dir) => {
      if (dir === "/proj") {
        return Promise.resolve([
          entry("slow", { is_dir: true }),
          entry("fast", { is_dir: true }),
        ]);
      }
      if (dir === "/proj/slow") {
        return new Promise((resolve) => {
          resolveSlow = resolve;
        });
      }
      return Promise.resolve([entry("fresh.ts", { dir: "/proj/fast" })]);
    });

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await user.dblClick(await screen.findByRole("option", { name: /slow/ }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.dblClick(await screen.findByRole("option", { name: /fast/ }));
    await screen.findByRole("option", { name: /fresh\.ts/ });

    await act(async () => {
      resolveSlow([entry("stale.ts", { dir: "/proj/slow" })]);
    });
    expect(screen.queryByRole("option", { name: /stale\.ts/ })).toBeNull();
    expect(screen.getByRole("option", { name: /fresh\.ts/ })).toBeInTheDocument();
  });

  it("supports inline create file, create folder, F2 rename, clipboard copy/cut/paste, and Trash confirmation", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockResolvedValue([
      entry("alpha.ts"),
      entry("beta.xlsx"),
    ]);
    vi.mocked(api.createFile).mockResolvedValue("/proj/new.ts");
    vi.mocked(api.createDir).mockResolvedValue("/proj/docs");
    vi.mocked(api.renamePath).mockResolvedValue("/proj/alpha2.ts");

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /alpha\.ts/ });

    // New File
    await user.click(screen.getByRole("button", { name: "New file" }));
    const createFileInput = screen.getByLabelText("New file name");
    await user.type(createFileInput, "new.ts{Enter}");
    await waitFor(() => expect(api.createFile).toHaveBeenCalledWith("/proj", "new.ts"));

    // New Folder
    await user.click(screen.getByRole("button", { name: "New folder" }));
    const createDirInput = screen.getByLabelText("New folder name");
    await user.type(createDirInput, "docs{Enter}");
    await waitFor(() => expect(api.createDir).toHaveBeenCalledWith("/proj", "docs"));

    // F2 Rename
    const alphaRow = screen.getByRole("option", { name: /alpha\.ts/ });
    await user.click(alphaRow);
    fireEvent.keyDown(alphaRow, { key: "F2" });
    const renameInput = screen.getByLabelText("Rename alpha.ts");
    await user.clear(renameInput);
    await user.type(renameInput, "alpha2.ts{Enter}");
    await waitFor(() =>
      expect(api.renamePath).toHaveBeenCalledWith("/proj/alpha.ts", "alpha2.ts")
    );

    // Copy + Paste (re-query row after rename unmounted/remounted it)
    const alphaAfterRename = await screen.findByRole("option", { name: /alpha\.ts/ });
    await user.click(alphaAfterRename);
    fireEvent.keyDown(alphaAfterRename, { key: "c", ctrlKey: true });
    fireEvent.keyDown(alphaAfterRename, { key: "v", ctrlKey: true });
    await waitFor(() =>
      expect(api.startFileJob).toHaveBeenCalledWith("copy", ["/proj/alpha.ts"], "/proj")
    );

    // Cut + Paste marks row as cut then moves
    const betaRow = screen.getByRole("option", { name: /beta\.xlsx/ });
    await user.click(betaRow);
    fireEvent.keyDown(betaRow, { key: "x", ctrlKey: true });
    expect(betaRow).toHaveAttribute("data-cut", "true");
    fireEvent.keyDown(betaRow, { key: "v", ctrlKey: true });
    await waitFor(() =>
      expect(api.startFileJob).toHaveBeenCalledWith("move", ["/proj/beta.xlsx"], "/proj")
    );

    // Multi-select Delete -> Trash confirmation dialog
    await user.click(alphaAfterRename);
    fireEvent.click(betaRow, { ctrlKey: true });
    fireEvent.keyDown(betaRow, { key: "Delete" });
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText(/Move 2 items to Trash\?/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Move to Trash" }));
    await waitFor(() =>
      expect(api.startFileJob).toHaveBeenCalledWith("trash", ["/proj/alpha.ts", "/proj/beta.xlsx"], null)
    );
  });

  it("says what is ready, and after a paste shows and selects the new items", async () => {
    const user = userEvent.setup();
    let files = [entry("a.ts"), entry("b.ts")];
    vi.mocked(api.listDirEntries).mockImplementation(async () => files);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);

    await user.click(await screen.findByRole("option", { name: /a\.ts/ }));
    await user.keyboard("{Control>}x{/Control}");
    expect(getNews()?.text).toBe("Ready to move: 1 item");
    await user.keyboard("{Control>}a{/Control}{Control>}c{/Control}");
    expect(getNews()?.text).toBe("Ready to paste: 2 items");
    await user.keyboard("{Control>}v{/Control}");

    files = [...files, entry("a copy.ts")];
    act(() => emit(ended({ results: ["/proj/a copy.ts"] })));
    const made = await screen.findByRole("option", { name: /a copy\.ts/ });
    expect(made).toHaveAttribute("data-selected", "true");
    expect(screen.getByRole("option", { name: /b\.ts/ })).not.toHaveAttribute("data-selected");
  });

  it("refreshes when a job from its folder ends in any way, and not for other folders", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValue([entry("a.ts")]);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /a\.ts/ });
    vi.mocked(api.listDirEntries).mockClear();

    await act(() => startJob("copy", ["/else/x"], "/other"));
    act(() => emit(ended({ state: "cancelled" })));
    expect(api.listDirEntries).not.toHaveBeenCalled();

    await act(() => startJob("move", ["/proj/a.ts"], "/other"));
    await act(async () => emit(ended({ kind: "move", state: "failed", error: "no" })));
    expect(api.listDirEntries).toHaveBeenCalledWith("/proj", false);
  });

  it("keeps the keyboard on the list, not a row, when a job ends", async () => {
    let files = [entry("a.ts"), entry("b.ts")];
    vi.mocked(api.listDirEntries).mockImplementation(async () => files);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /a\.ts/ });
    const list = screen.getByRole("listbox");
    const root = list.closest<HTMLElement>("[tabindex]")!;
    await act(() => startJob("copy", ["/proj/a.ts"], "/proj"));
    act(() => root.focus());

    files = [...files, entry("c.ts")];
    await act(async () => emit(ended({ results: ["/proj/c.ts"] })));
    await screen.findByRole("option", { name: /c\.ts/ });

    expect(document.activeElement).toBe(root);
  });

  for (const begin of ["{F2}", "new"]) {
    it(`lists again after a job only once a name is typed (${begin})`, async () => {
      const user = userEvent.setup();
      let files = [entry("a.ts"), entry("b.ts")];
      vi.mocked(api.listDirEntries).mockImplementation(async () => files);
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await user.click(await screen.findByRole("option", { name: /a\.ts/ }));
      await act(() => startJob("copy", ["/proj/b.ts"], "/proj"));
      if (begin === "new") await user.click(screen.getByRole("button", { name: "New file" }));
      else await user.keyboard(begin);
      const field = screen.getByRole("textbox", { name: /Rename|New file/ });
      vi.mocked(api.listDirEntries).mockClear();

      files = [entry("0.ts"), ...files];
      await act(async () => emit(ended({ results: ["/proj/0.ts"] })));
      expect(api.listDirEntries).not.toHaveBeenCalled();
      expect(field).toHaveFocus();

      await user.keyboard("{Escape}");
      expect(await screen.findByRole("option", { name: /0\.ts/ })).toHaveAttribute("data-selected", "true");
    });
  }

  it("lets go of what it moved to Trash, also when a new file takes the name", async () => {
    const user = userEvent.setup();
    let files = [entry("a.ts"), entry("b.ts")];
    vi.mocked(api.listDirEntries).mockImplementation(async () => files);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await user.click(await screen.findByRole("option", { name: /a\.ts/ }));
    await user.keyboard("{Delete}");
    await user.click(screen.getByRole("button", { name: "Move to Trash" }));

    files = [entry("b.ts")];
    await act(async () => emit(ended({ kind: "trash" })));
    files = [entry("a.ts"), entry("b.ts")];
    await user.click(screen.getByRole("button", { name: "Refresh folder" }));
    expect(await screen.findByRole("option", { name: /a\.ts/ })).not.toHaveAttribute("data-selected");
    // Shift+Down selects from the anchor, which went with the file.
    screen.getByRole("option", { name: /a\.ts/ }).focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(screen.getByRole("option", { name: /b\.ts/ })).toHaveAttribute("data-selected", "true");
    expect(screen.getByRole("option", { name: /a\.ts/ })).not.toHaveAttribute("data-selected");
  });

  it("renders color-coded icons using CSS variables", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValue([
      entry("folder", { is_dir: true }),
      entry("app.ts"),
      entry("photo.png"),
      entry("doc.pdf"),
      entry("sheet.xlsx"),
      entry("slides.pptx"),
      entry("clip.mp4"),
    ]);

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /app\.ts/ });

    const listbox = screen.getByRole("listbox");
    for (const label of [/folder/, /app\.ts/, /photo\.png/, /doc\.pdf/, /sheet\.xlsx/, /slides\.pptx/, /clip\.mp4/]) {
      const btn = within(listbox).getByRole("option", { name: label });
      const svg = btn.querySelector("svg");
      expect(svg).not.toBeNull();
      expect(svg?.style.color).toMatch(/^var\(--color-/);
    }
  });

  describe("keyboard", () => {
    const list = () =>
      vi.mocked(api.listDirEntries).mockImplementation(async (dir) =>
        dir === "/proj"
          ? [entry("src", { is_dir: true }), entry("main.ts")]
          : [entry("app.tsx", { dir: "/proj/src" })]
      );

    it("Enter on the trash question answers it instead of opening the file", async () => {
      const user = userEvent.setup();
      list();
      const onOpenFile = vi.fn();
      render(<FileExplorerView rootDir="/proj" onOpenFile={onOpenFile} />);
      await user.click(await screen.findByRole("option", { name: /main\.ts/ }));
      await user.keyboard("{Delete}");
      screen.getByRole("button", { name: "Move to Trash" }).focus();
      await user.keyboard("{Enter}");
      expect(api.startFileJob).toHaveBeenCalledWith("trash", ["/proj/main.ts"], null);
      expect(onOpenFile).not.toHaveBeenCalled();
    });

    it("Enter on a toolbar button presses it while a file is selected", async () => {
      const user = userEvent.setup();
      list();
      const onOpenFile = vi.fn();
      render(<FileExplorerView rootDir="/proj" onOpenFile={onOpenFile} />);
      await user.click(await screen.findByRole("option", { name: /main\.ts/ }));
      screen.getByRole("button", { name: "New folder" }).focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("textbox", { name: "New folder name" })).toHaveFocus();
      expect(onOpenFile).not.toHaveBeenCalled();
    });

    it("keeps working after entering a folder and going back", async () => {
      const user = userEvent.setup();
      list();
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await user.click(await screen.findByRole("option", { name: /src/ }));
      await user.keyboard("{Enter}");
      const inside = await screen.findByRole("option", { name: /app\.tsx/ });
      await user.keyboard("{ArrowDown}");
      expect(inside).toHaveAttribute("data-selected", "true");
      await user.keyboard("{Backspace}");
      await screen.findByRole("option", { name: /main\.ts/ });
      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("option", { name: /src/ })).toHaveAttribute("data-selected", "true");
    });

    it("stays on the file after a rename, and after a cancelled one", async () => {
      const user = userEvent.setup();
      let name = "main.ts";
      vi.mocked(api.listDirEntries).mockImplementation(async () => [entry("a.ts"), entry(name)]);
      vi.mocked(api.renamePath).mockImplementation(async (_path, next) => {
        name = next;
        return `/proj/${next}`;
      });
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await user.click(await screen.findByRole("option", { name: /main\.ts/ }));
      await user.keyboard("{F2}{Escape}");
      expect(screen.getByRole("option", { name: /main\.ts/ })).toHaveFocus();
      await user.keyboard("{F2}z{Enter}");
      await waitFor(() => expect(screen.getByRole("option", { name: /z\.ts/ })).toHaveFocus());
    });
  });

  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => entry(`f${String(i).padStart(4, "0")}.txt`));
  const option = (name: string | RegExp) => screen.getByRole("option", { name });
  const names = () =>
    screen.getAllByRole("option").map((row) => row.querySelector(".explorer-name")!.textContent);
  const selected = () =>
    screen
      .queryAllByRole("option", { selected: true })
      .map((row) => row.querySelector(".explorer-name")!.textContent);
  const show = async (files: DirEntryItem[] | (() => DirEntryItem[]), paneId?: string) => {
    vi.mocked(api.listDirEntries).mockImplementation(async () =>
      typeof files === "function" ? files() : files
    );
    const view = render(<FileExplorerView rootDir="/proj" paneId={paneId} onOpenFile={vi.fn()} />);
    await waitFor(() => expect(screen.queryAllByRole("option").length + screen.queryAllByRole("row").length).toBeGreaterThan(0));
    return view;
  };

  describe("a folder with 5,000 files", () => {
    it("draws only the rows in view, with their place in the whole, and one Tab stop", async () => {
      await show(many(5000));
      const rows = screen.getAllByRole("option");
      expect(rows.length).toBeGreaterThan(10);
      expect(rows.length).toBeLessThan(60);
      expect(rows[1]).toHaveAttribute("aria-setsize", "5000");
      expect(rows[1]).toHaveAttribute("aria-posinset", "2");
      expect(rows[1]).toHaveAttribute("aria-selected", "false");
      expect(rows.filter((row) => row.tabIndex === 0)).toEqual([rows[0]]);
    });

    it("goes to the ends and by pages, and Shift takes rows that are not drawn", async () => {
      const user = userEvent.setup();
      await show(many(5000));
      await user.click(option(/f0000/));
      await user.keyboard("{End}");
      expect(option(/f4999/)).toHaveFocus();
      expect(selected()).toEqual(["f4999.txt"]);
      await user.keyboard("{Home}");
      expect(option(/f0000/)).toHaveFocus();
      await user.keyboard("{PageDown}");
      const page = Number(document.activeElement!.getAttribute("aria-posinset")) - 1;
      expect(page).toBeGreaterThan(10);
      expect(page).toBeLessThan(20);
      await user.keyboard("{PageUp}");
      expect(option(/f0000/)).toHaveFocus();
      await user.keyboard("{Shift>}{PageDown}{/Shift}");
      expect(option(new RegExp(`f00${page}`))).toHaveFocus();
      expect(selected()).toHaveLength(page + 1);
      await user.keyboard("{Shift>}{PageUp}{/Shift}");
      expect(option(/f0000/)).toHaveFocus();
      expect(selected()).toEqual(["f0000.txt"]);

      await user.keyboard("{Shift>}{End}{/Shift}");
      expect(option(/f4999/)).toHaveFocus();
      await user.keyboard("{Delete}");
      expect(screen.getByText("Move 5000 items to Trash?")).toBeInTheDocument();
    });

    it("renames the chosen file after it was scrolled out of view", async () => {
      const user = userEvent.setup();
      await show(many(5000));
      await user.click(option(/f0001/));
      const list = screen.getByRole("listbox");
      list.scrollTop = 100_000;
      fireEvent.scroll(list);
      expect(option(/f0001/)).toHaveFocus();
      await user.keyboard("{F2}");
      expect(screen.getByRole("textbox", { name: "Rename f0001.txt" })).toHaveFocus();
    });
  });

  it("goes to the name that is typed, and starts over after a pause", async () => {
    const user = userEvent.setup();
    let now = 1000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await show([entry("alpha"), entry("beta"), entry("bravo"), entry("my file"), entry("rho")]);
    await user.click(option(/alpha/));
    await user.keyboard("br");
    expect(option(/bravo/)).toHaveFocus();
    expect(selected()).toEqual(["bravo"]);
    now += 701;
    await user.keyboard("r");
    expect(option(/rho/)).toHaveFocus();
    now += 701;
    await user.keyboard("my f");
    expect(option(/my file/)).toHaveFocus();
  });

  it("leaves the keyboard to the press that makes its Pane the active one", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockResolvedValue([entry("a.ts"), entry("b.ts")]);
    const view = (focused: boolean, seq: number) => (
      <FileExplorerView rootDir="/proj" focused={focused} focusRequestSeq={seq} onOpenFile={vi.fn()} />
    );
    const { rerender } = render(view(false, 1));
    await user.click(await screen.findByRole("option", { name: /a\.ts/ }));
    act(() => (document.activeElement as HTMLElement).blur());

    // The press makes the Pane active before the browser focuses what was pressed. Moving the
    // list now would put another row under the pointer.
    fireEvent.pointerDown(option(/b\.ts/));
    rerender(view(true, 1));
    expect(document.body).toHaveFocus();
    fireEvent.pointerUp(option(/b\.ts/));

    rerender(view(true, 2));
    expect(option(/a\.ts/)).toHaveFocus();
  });

  it("selects with Space", async () => {
    const user = userEvent.setup();
    await show([entry("a.ts"), entry("b.ts")]);
    await user.click(option(/a\.ts/));
    fireEvent.click(option(/a\.ts/), { ctrlKey: true });
    expect(selected()).toEqual([]);
    await user.keyboard(" ");
    expect(selected()).toEqual(["a.ts"]);
  });

  describe("Details view", () => {
    const files = [
      entry("big.png", { size_bytes: 900, modified_ms: 1_000 }),
      entry("new.ts", { size_bytes: 10, modified_ms: 3_000 }),
      entry("zed", { is_dir: true, modified_ms: 2_000 }),
      entry("old.md", { size_bytes: 500, modified_ms: 500 }),
    ];
    const rowNames = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector(".explorer-name")!.textContent);
    const toDetails = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole("button", { name: "Change view" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: /Details/ }));
    };

    it("has columns, sorts by a header and back, and keeps folders first", async () => {
      const user = userEvent.setup();
      await show(files);
      await toDetails(user);
      const headers = screen.getAllByRole("columnheader");
      expect(headers.map((h) => h.textContent)).toEqual(["Name", "Size", "Modified", "Type"]);
      expect(headers[0]).toHaveAttribute("aria-sort", "ascending");
      expect(rowNames()).toEqual(["zed", "big.png", "new.ts", "old.md"]);
      expect(screen.getByRole("row", { name: /big\.png/ })).toHaveTextContent("Image");
      expect(screen.getByRole("row", { name: /zed/ })).toHaveTextContent("Folder");

      await user.click(screen.getByRole("button", { name: "Size" }));
      expect(headers[1]).toHaveAttribute("aria-sort", "descending");
      expect(rowNames()).toEqual(["zed", "big.png", "old.md", "new.ts"]);
      await user.click(screen.getByRole("button", { name: "Size" }));
      expect(headers[1]).toHaveAttribute("aria-sort", "ascending");
      expect(rowNames()).toEqual(["zed", "new.ts", "old.md", "big.png"]);

      // The same order in the list, where the sort menu can turn it around.
      await user.click(screen.getByRole("button", { name: "Change view" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: /List/ }));
      expect(names()).toEqual(["zed", "new.ts", "old.md", "big.png"]);
      await user.click(screen.getByRole("button", { name: "Sort files" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: /Descending/ }));
      expect(names()).toEqual(["zed", "big.png", "old.md", "new.ts"]);
    });

    it("is a grid with one Tab stop, and takes the same keys", async () => {
      const user = userEvent.setup();
      await show(files);
      await toDetails(user);
      const grid = screen.getByRole("grid");
      expect(grid).toHaveAttribute("aria-rowcount", "5");
      const rows = screen.getAllByRole("row").slice(1);
      expect(rows[0]).toHaveAttribute("aria-posinset", "1");
      expect(rows[0]).toHaveAttribute("aria-setsize", "4");
      expect([...grid.querySelectorAll<HTMLElement>("button, [tabindex]")].filter((el) => el.tabIndex === 0)).toEqual([
        rows[0],
      ]);
      await user.click(rows[0]);
      await user.keyboard("{End}{F2}");
      expect(screen.getByRole("textbox", { name: "Rename old.md" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("row", { name: /old\.md/ })).toHaveFocus();
    });

    it("is remembered, with the sort and hidden files, by every explorer", async () => {
      const user = userEvent.setup();
      const first = await show(files);
      await toDetails(user);
      await user.click(screen.getByRole("button", { name: "Modified" }));
      await user.click(screen.getByRole("button", { name: "Show hidden files" }));
      first.unmount();
      resetExplorerSettings();

      await show(files);
      expect(screen.getByRole("grid")).toBeInTheDocument();
      expect(screen.getByRole("columnheader", { name: "Modified" })).toHaveAttribute("aria-sort", "descending");
      expect(api.listDirEntries).toHaveBeenLastCalledWith("/proj", true);
    });
  });

  it("keeps the selection, the scroll and a rename in progress over a refresh", async () => {
    const user = userEvent.setup();
    let files = many(200);
    await show(() => files);
    const list = screen.getByRole("listbox");
    await user.click(option(/f0002/));
    await user.keyboard("{F2}");
    const field = screen.getByRole("textbox", { name: "Rename f0002.txt" });
    await user.clear(field);
    await user.type(field, "half");
    list.scrollTop = 64;
    files = [entry("a-new.txt"), ...files];
    await act(() => startJob("copy", ["/proj/f0001.txt"], "/proj"));
    await act(async () => emit(ended({})));
    expect(screen.getByRole("listbox")).toBe(list);
    expect(list.scrollTop).toBe(64);
    expect(screen.getByRole("textbox", { name: "Rename f0002.txt" })).toBe(field);
    expect(field).toHaveValue("half");
    expect(field).toHaveFocus();
  });

  describe("the folder of a Pane", () => {
    const tree = () =>
      vi.mocked(api.listDirEntries).mockImplementation(async (dir) => {
        if (dir === "/proj") return [entry("src", { is_dir: true })];
        if (dir === "/proj/src") return [entry("app.tsx", { dir })];
        throw new Error("gone");
      });
    const open = (paneId: string) =>
      render(<FileExplorerView rootDir="/proj" paneId={paneId} onOpenFile={vi.fn()} />);

    it("opens again where it was left, also after a restart", async () => {
      const user = userEvent.setup();
      tree();
      const first = open("pane-1");
      await user.dblClick(await screen.findByRole("option", { name: /src/ }));
      await screen.findByRole("option", { name: /app\.tsx/ });
      first.unmount();

      const second = open("pane-2");
      expect(await screen.findByRole("option", { name: /src/ })).toBeInTheDocument();
      second.unmount();

      resetExplorerSettings();
      open("pane-1");
      expect(await screen.findByRole("option", { name: /app\.tsx/ })).toBeInTheDocument();
    });

    it("opens the project root when that folder is gone", async () => {
      tree();
      rememberFolder("pane-1", "/proj", "/proj/old");
      open("pane-1");
      expect(await screen.findByRole("option", { name: /src/ })).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("keeps the folder it could not open until the user goes somewhere", async () => {
      const user = userEvent.setup();
      tree();
      rememberFolder("pane-1", "/proj", "/proj/old");
      open("pane-1");
      const src = await screen.findByRole("option", { name: /src/ });
      expect(recallFolder("pane-1", "/proj")).toBe("/proj/old");
      await user.dblClick(src);
      expect(recallFolder("pane-1", "/proj")).toBe("/proj/src");
    });

    it("stays in its folder when a later listing fails", async () => {
      const user = userEvent.setup();
      tree();
      rememberFolder("pane-1", "/proj", "/proj/src");
      open("pane-1");
      await screen.findByRole("option", { name: /app\.tsx/ });
      vi.mocked(api.listDirEntries).mockRejectedValue(new Error("busy"));
      await user.click(screen.getByRole("button", { name: "Refresh folder" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("busy");
      expect(screen.getByRole("navigation", { name: "Folder path" })).toHaveAttribute("title", "/proj/src");
      expect(recallFolder("pane-1", "/proj")).toBe("/proj/src");
    });
  });

  it.each([
    ["New file", "New file name", ".env"],
    ["New folder", "New folder name", "node_modules"],
  ])("shows hidden files after %s makes a hidden one", async (button, field, name) => {
    const user = userEvent.setup();
    const made = entry(name, { is_hidden: true });
    vi.mocked(api.listDirEntries).mockImplementation(async (_dir, hidden) =>
      hidden ? [entry("a.ts"), made] : [entry("a.ts")]
    );
    vi.mocked(api.createFile).mockResolvedValue(made.path);
    vi.mocked(api.createDir).mockResolvedValue(made.path);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("option", { name: /a\.ts/ });
    await user.click(screen.getByRole("button", { name: button }));
    await user.type(screen.getByRole("textbox", { name: field }), `${name}{Enter}`);
    const row = await screen.findByRole("option", { name: new RegExp(name.replace(".", "\\.")) });
    expect(row).toHaveAttribute("aria-selected", "true");
    await waitFor(() => expect(row).toHaveFocus());
    expect(screen.getByRole("button", { name: "Hide hidden files" })).toBeInTheDocument();
    expect(getNews()).toEqual({ kind: "note", text: "Hidden files are shown now" });
  });

  it("moves only from the list, not from a button or a column header", async () => {
    const user = userEvent.setup();
    await show([entry("a.ts"), entry("b.ts")]);
    await user.click(option(/a\.ts/));
    const button = screen.getByRole("button", { name: "New folder" });
    const crumb = within(screen.getByRole("navigation", { name: "Folder path" })).getByRole("button");
    for (const control of [button, crumb]) {
      control.focus();
      await user.keyboard("{ArrowDown}{End}{PageDown}");
      expect(control).toHaveFocus();
      expect(selected()).toEqual(["a.ts"]);
    }
  });

  it("forgets what was typed after an arrow, a click and a new folder", async () => {
    const user = userEvent.setup();
    vi.spyOn(Date, "now").mockReturnValue(1000);
    vi.mocked(api.listDirEntries).mockImplementation(async (dir) =>
      dir === "/proj"
        ? [entry("bin", { is_dir: true }), entry("alpha"), entry("beta"), entry("ink"), entry("rho")]
        : [entry("apple", { dir }), entry("nut", { dir })]
    );
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await user.click(await screen.findByRole("option", { name: /alpha/ }));
    await user.keyboard("b{ArrowDown}r");
    expect(option(/rho/)).toHaveFocus();
    await user.click(option(/alpha/));
    await user.keyboard("b");
    await user.click(option(/alpha/));
    await user.keyboard("i");
    expect(option(/ink/)).toHaveFocus();
    await user.dblClick(option(/bin/));
    await screen.findByRole("option", { name: /apple/ });
    await user.keyboard("n");
    expect(option(/nut/)).toHaveFocus();
  });

  it("listens to focus requests again after a press that was cancelled", async () => {
    const view = (seq: number) => (
      <FileExplorerView rootDir="/proj" focused focusRequestSeq={seq} onOpenFile={vi.fn()} />
    );
    vi.mocked(api.listDirEntries).mockResolvedValue([entry("a.ts")]);
    const { rerender } = render(view(1));
    const row = await screen.findByRole("option", { name: /a\.ts/ });
    fireEvent.pointerDown(row);
    fireEvent.pointerCancel(row);
    rerender(view(2));
    expect(row).toHaveFocus();
  });

  it.each([
    ["out of view", 3000],
    ["still in view", 0],
  ])("takes the keyboard from a row %s to what was pasted, and never drops it", async (_, scrolled) => {
    const user = userEvent.setup();
    let listed!: (items: DirEntryItem[]) => void;
    await show(many(200));
    await user.click(option(/f0005/));
    const list = screen.getByRole("listbox");
    list.scrollTop = scrolled;
    fireEvent.scroll(list);
    await act(() => startJob("copy", ["/else/x"], "/proj"));
    vi.mocked(api.listDirEntries).mockImplementation(
      () => new Promise((resolve) => (listed = resolve))
    );
    act(() => emit(ended({ results: ["/proj/pasted"] })));
    expect(document.body).not.toHaveFocus();
    await act(async () => listed([...many(200), entry("pasted")]));
    expect(option(/pasted/)).toHaveFocus();
  });

  it("keeps the chosen file in view when the view changes", async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    // Without a height to scroll, every offset is cut to zero.
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(20_000);
    try {
      await show(many(200));
      await user.click(option(/f0000/));
      await user.keyboard("{End}");
      scrollTo.mockClear();
      await user.click(screen.getByRole("button", { name: "Change view" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: /Details/ }));
      expect(scrollTo.mock.calls.at(-1)?.[0].top).toBeGreaterThan(5000);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollTo;
    }
  });

  it("has the less used buttons in one menu for a narrow Pane", async () => {
    const user = userEvent.setup();
    await show([entry("a.ts")]);
    const more = async (name: RegExp) => {
      await user.click(screen.getByRole("button", { name: "More actions" }));
      await user.click(screen.getByRole("menuitem" + (name.source === "Show hidden files" ? "checkbox" : ""), { name }));
    };
    await more(/New file/);
    expect(screen.getByRole("textbox", { name: "New file name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await more(/New folder/);
    expect(screen.getByRole("textbox", { name: "New folder name" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await more(/Show hidden files/);
    await waitFor(() => expect(api.listDirEntries).toHaveBeenLastCalledWith("/proj", true));
    vi.mocked(api.listDirEntries).mockClear();
    await more(/Refresh folder/);
    expect(api.listDirEntries).toHaveBeenCalled();
  });

  describe("Grid view", () => {
    // 600 px wide with 10 px on either side: five tiles of at least 112 px.
    const names = Array.from({ length: 13 }, (_, i) => `f${String(i).padStart(2, "0")}.txt`);
    const grid = async (entries: DirEntryItem[], props: { onOpenFile?: (path: string) => void } = {}) => {
      localStorage.setItem("tony-explorer", JSON.stringify({ view: "grid" }));
      resetExplorerSettings();
      vi.mocked(api.listDirEntries).mockResolvedValue(entries);
      const view = render(<FileExplorerView rootDir="/proj" onOpenFile={props.onOpenFile ?? vi.fn()} />);
      await screen.findAllByRole("option");
      return view;
    };
    const tile = (name: string) => screen.getByRole("option", { name: new RegExp(name.replace(".", "\\.")) });
    const chosen = () =>
      screen.getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true").map((o) => o.textContent);

    it("is chosen in the View menu and remembered", async () => {
      const user = userEvent.setup();
      vi.mocked(api.listDirEntries).mockResolvedValue([entry("a.txt")]);
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await screen.findByRole("option");
      await user.click(screen.getByRole("button", { name: "Change view" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: "Grid" }));
      expect(screen.getByRole("listbox")).toHaveClass("explorer-grid");
      resetExplorerSettings();
      expect(JSON.parse(localStorage.getItem("tony-explorer")!).view).toBe("grid");
    });

    it("moves in two dimensions with the arrows, and Shift extends", async () => {
      const user = userEvent.setup();
      await grid(names.map((n) => entry(n)));
      await user.click(tile("f00.txt"));
      const press = async (keys: string, name: string) => {
        await user.keyboard(keys);
        expect(tile(name)).toHaveFocus();
      };
      await press("{ArrowRight}", "f01.txt");
      await press("{ArrowDown}", "f06.txt");
      await press("{ArrowLeft}", "f05.txt");
      await press("{ArrowUp}", "f00.txt");
      // There is nothing further that way.
      await press("{ArrowUp}", "f00.txt");
      await press("{ArrowLeft}", "f00.txt");
      // Down into a shorter last row goes to its end.
      await press("{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowDown}", "f09.txt");
      await press("{ArrowDown}", "f12.txt");
      await press("{ArrowDown}", "f12.txt");
      await press("{ArrowRight}", "f12.txt");
      await press("{Home}", "f00.txt");
      await press("{End}", "f12.txt");
      await press("{Home}{Shift>}{ArrowDown}{/Shift}", "f05.txt");
      expect(chosen()).toEqual(names.slice(0, 6).map((n) => expect.stringContaining(n)));
      // Three rows of 148 px fit above the next one, fifteen tiles.
      await press("{Home}{PageDown}", "f12.txt");
      await press("{PageUp}", "f00.txt");
      await press("f07", "f07.txt");
    });

    it("has as many columns as the width allows", async () => {
      const user = userEvent.setup();
      vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(260);
      await grid(names.map((n) => entry(n)));
      await user.click(tile("f00.txt"));
      await user.keyboard("{ArrowDown}");
      expect(tile("f02.txt")).toHaveFocus();
    });

    it("draws only the tiles in view, and renames in place", async () => {
      const user = userEvent.setup();
      await grid(Array.from({ length: 1000 }, (_, i) => entry(`f${String(i).padStart(4, "0")}.txt`)));
      expect(screen.getAllByRole("option").length).toBeLessThan(50);
      await user.click(tile("f0001.txt"));
      await user.keyboard("{F2}");
      expect(screen.getByRole("textbox", { name: "Rename f0001.txt" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(tile("f0001.txt")).toHaveFocus();
      await user.keyboard("{End}");
      expect(tile("f0999.txt")).toHaveFocus();
    });

    const thousand = Array.from({ length: 1000 }, (_, i) => entry(`f${String(i).padStart(4, "0")}.txt`));
    const scrollSpy = () => {
      const scrollTo = vi.fn();
      Element.prototype.scrollTo = scrollTo;
      // Without a height to scroll, every offset is cut to zero.
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(200_000);
      return { scrollTo, last: () => scrollTo.mock.calls.at(-1)?.[0].top as number };
    };
    afterEach(() => {
      delete (Element.prototype as Partial<Element>).scrollTo;
      vi.unstubAllGlobals();
    });

    it("has the cursor in view after coming from the list", async () => {
      const user = userEvent.setup();
      const scroll = scrollSpy();
      vi.mocked(api.listDirEntries).mockResolvedValue(thousand);
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await user.click(await screen.findByRole("option", { name: /f0000/ }));
      await user.keyboard("{PageDown>29/}");
      const at = Number(document.activeElement!.getAttribute("data-index"));
      expect(at).toBeGreaterThan(450);
      await user.click(screen.getByRole("button", { name: "Change view" }));
      await user.click(screen.getByRole("menuitemcheckbox", { name: "Grid" }));
      // Its row, of five tiles and 148 px each, at the bottom of the 600 px in view.
      const bottom = Math.floor(at / 5) * 148 + 148 - 600;
      expect(Math.abs(scroll.last() - bottom)).toBeLessThan(20);
    });

    /** Shows the grid and returns a way to scroll it and then make the Pane narrower. */
    const resizable = async () => {
      let width = 600;
      vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
      const observed: (() => void)[] = [];
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(private changed: (entries: never[]) => void) {}
          observe(element: Element) {
            if (element.classList.contains("explorer-grid")) observed.push(() => this.changed([]));
          }
          unobserve() {}
          disconnect() {}
        }
      );
      const scroll = scrollSpy();
      await grid(thousand);
      const list = screen.getByRole("listbox");
      return {
        ...scroll,
        narrow: async (scrolled: number) => {
          list.scrollTop = scrolled;
          fireEvent.scroll(list);
          scroll.scrollTo.mockClear();
          // Two columns instead of five.
          width = 260;
          await act(async () => observed.forEach((changed) => changed()));
        },
      };
    };

    it("keeps the first item in view when the columns change", async () => {
      const grid = await resizable();
      // Row 100 is at the top: item 500, which is in row 250 of two columns.
      await grid.narrow(100 * 148 + 2);
      expect(Math.abs(grid.last() - 250 * 148)).toBeLessThan(20);
    });

    it("keeps the cursor in view when the columns change, if it was", async () => {
      const user = userEvent.setup();
      const grid = await resizable();
      await user.click(tile("f0012.txt"));
      await grid.narrow(0);
      // Row 6 of two columns, at the bottom of the view.
      expect(Math.abs(grid.last() - (6 * 148 + 148 - 600))).toBeLessThan(20);
    });

    it("asks for thumbnails of pictures in view only, and shows the icon when one fails", async () => {
      let made = 0;
      URL.createObjectURL = () => `blob:${made++}`;
      URL.revokeObjectURL = vi.fn();
      vi.mocked(api.thumbnail).mockImplementation(async (path) => {
        if (path.endsWith("bad.png")) throw "broken";
        return new ArrayBuffer(4);
      });
      const pictures = Array.from({ length: 200 }, (_, i) => entry(`p${String(i).padStart(3, "0")}.png`));
      const view = await grid([entry("bad.png"), entry("icon.svg"), ...pictures]);
      await waitFor(() => expect(tile("p000.png").querySelector("img")).toHaveAttribute("src", expect.stringContaining("blob:")));
      expect(tile("bad.png").querySelector("img")).toBeNull();
      expect(tile("bad.png").querySelector("svg")).not.toBeNull();
      expect(tile("icon.svg").querySelector("img")).toBeNull();
      const asked = vi.mocked(api.thumbnail).mock.calls.map(([path]) => path);
      // Five rows of five are in view, the last one partly; the rows drawn ahead are not.
      // All but the SVG are asked for, and all but the broken one give a URL.
      await waitFor(() => expect(made).toBe(23));
      expect(screen.getAllByRole("option").length).toBeGreaterThan(25);
      expect(vi.mocked(api.thumbnail)).toHaveBeenCalledTimes(24);
      expect(asked).not.toContain("/proj/icon.svg");
      view.unmount();
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(23);
    });
  });
});
