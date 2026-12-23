import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileExplorerView } from "./FileExplorerView";
import { clearFileClipboard } from "../lib/fileClipboard";
import { resetFileJobs, startJob } from "../lib/fileJobs";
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
    vi.mocked(api.startFileJob).mockResolvedValue("job");
    vi.mocked(api.onFileJob).mockImplementation(async (handler) => {
      emit = handler;
      return () => {};
    });
  });

  afterEach(() => {
    cleanup();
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
    const fileRow = await screen.findByRole("button", { name: /main\.ts/ });

    await user.click(fileRow);
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(fileRow).toHaveAttribute("data-selected", "true");

    await user.dblClick(fileRow);
    expect(onOpenFile).toHaveBeenCalledWith("/proj/main.ts");

    const dirRow = screen.getByRole("button", { name: /src/ });
    await user.dblClick(dirRow);
    expect(await screen.findByRole("button", { name: /app\.tsx/ })).toBeInTheDocument();
  });

  it("supports Ctrl+Click, Shift+Click, and Ctrl+A multi-select", async () => {
    const user = userEvent.setup();
    vi.mocked(api.listDirEntries).mockResolvedValue([
      entry("a.ts"),
      entry("b.png"),
      entry("c.pdf"),
    ]);

    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    const a = await screen.findByRole("button", { name: /a\.ts/ });
    const b = screen.getByRole("button", { name: /b\.png/ });
    const c = screen.getByRole("button", { name: /c\.pdf/ });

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
    await screen.findByRole("button", { name: /README\.md/ });
    expect(api.listDirEntries).toHaveBeenCalledWith("/proj", false);
    expect(screen.queryByRole("button", { name: /\.env/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Show hidden files" }));
    const envRow = await screen.findByRole("button", { name: /\.env/ });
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
    await user.dblClick(await screen.findByRole("button", { name: /src/ }));
    await user.dblClick(await screen.findByRole("button", { name: /lib/ }));
    await screen.findByRole("button", { name: /util\.ts/ });

    const nav = screen.getByRole("navigation", { name: "Folder path" });
    await user.click(within(nav).getByRole("button", { name: "src" }));
    expect(await screen.findByRole("button", { name: /lib/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: /util\.ts/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Forward" }));
    expect(await screen.findByRole("button", { name: /lib/ })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Project root" }));
    expect(await screen.findByRole("button", { name: /src/ })).toBeInTheDocument();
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
    await user.dblClick(await screen.findByRole("button", { name: /slow/ }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.dblClick(await screen.findByRole("button", { name: /fast/ }));
    await screen.findByRole("button", { name: /fresh\.ts/ });

    await act(async () => {
      resolveSlow([entry("stale.ts", { dir: "/proj/slow" })]);
    });
    expect(screen.queryByRole("button", { name: /stale\.ts/ })).toBeNull();
    expect(screen.getByRole("button", { name: /fresh\.ts/ })).toBeInTheDocument();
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
    await screen.findByRole("button", { name: /alpha\.ts/ });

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
    const alphaRow = screen.getByRole("button", { name: /alpha\.ts/ });
    await user.click(alphaRow);
    fireEvent.keyDown(alphaRow, { key: "F2" });
    const renameInput = screen.getByLabelText("Rename alpha.ts");
    await user.clear(renameInput);
    await user.type(renameInput, "alpha2.ts{Enter}");
    await waitFor(() =>
      expect(api.renamePath).toHaveBeenCalledWith("/proj/alpha.ts", "alpha2.ts")
    );

    // Copy + Paste (re-query row after rename unmounted/remounted it)
    const alphaAfterRename = await screen.findByRole("button", { name: /alpha\.ts/ });
    await user.click(alphaAfterRename);
    fireEvent.keyDown(alphaAfterRename, { key: "c", ctrlKey: true });
    fireEvent.keyDown(alphaAfterRename, { key: "v", ctrlKey: true });
    await waitFor(() =>
      expect(api.startFileJob).toHaveBeenCalledWith("copy", ["/proj/alpha.ts"], "/proj")
    );

    // Cut + Paste marks row as cut then moves
    const betaRow = screen.getByRole("button", { name: /beta\.xlsx/ });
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

    await user.click(await screen.findByRole("button", { name: /a\.ts/ }));
    await user.keyboard("{Control>}x{/Control}");
    expect(getNews()?.text).toBe("Ready to move: 1 item");
    await user.keyboard("{Control>}a{/Control}{Control>}c{/Control}");
    expect(getNews()?.text).toBe("Ready to paste: 2 items");
    await user.keyboard("{Control>}v{/Control}");

    files = [...files, entry("a copy.ts")];
    act(() => emit(ended({ results: ["/proj/a copy.ts"] })));
    const made = await screen.findByRole("button", { name: /a copy\.ts/ });
    expect(made).toHaveAttribute("data-selected", "true");
    expect(screen.getByRole("button", { name: /b\.ts/ })).not.toHaveAttribute("data-selected");
  });

  it("refreshes when a job from its folder ends in any way, and not for other folders", async () => {
    vi.mocked(api.listDirEntries).mockResolvedValue([entry("a.ts")]);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await screen.findByRole("button", { name: /a\.ts/ });
    vi.mocked(api.listDirEntries).mockClear();

    await act(() => startJob("copy", ["/else/x"], "/other"));
    act(() => emit(ended({ state: "cancelled" })));
    expect(api.listDirEntries).not.toHaveBeenCalled();

    await act(() => startJob("move", ["/proj/a.ts"], "/other"));
    await act(async () => emit(ended({ kind: "move", state: "failed", error: "no" })));
    expect(api.listDirEntries).toHaveBeenCalledWith("/proj", false);
  });

  it("lets go of what it moved to Trash, also when a new file takes the name", async () => {
    const user = userEvent.setup();
    let files = [entry("a.ts"), entry("b.ts")];
    vi.mocked(api.listDirEntries).mockImplementation(async () => files);
    render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
    await user.click(await screen.findByRole("button", { name: /a\.ts/ }));
    await user.keyboard("{Delete}");
    await user.click(screen.getByRole("button", { name: "Move to Trash" }));

    files = [entry("b.ts")];
    await act(async () => emit(ended({ kind: "trash" })));
    files = [entry("a.ts"), entry("b.ts")];
    await user.click(screen.getByRole("button", { name: "Refresh folder" }));
    expect(await screen.findByRole("button", { name: /a\.ts/ })).not.toHaveAttribute("data-selected");
    // Shift+Down selects from the anchor, which went with the file.
    screen.getByRole("button", { name: /a\.ts/ }).focus();
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(screen.getByRole("button", { name: /b\.ts/ })).toHaveAttribute("data-selected", "true");
    expect(screen.getByRole("button", { name: /a\.ts/ })).not.toHaveAttribute("data-selected");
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
    await screen.findByRole("button", { name: /app\.ts/ });

    const listbox = screen.getByRole("listbox");
    for (const label of [/folder/, /app\.ts/, /photo\.png/, /doc\.pdf/, /sheet\.xlsx/, /slides\.pptx/, /clip\.mp4/]) {
      const btn = within(listbox).getByRole("button", { name: label });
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
      await user.click(await screen.findByRole("button", { name: /main\.ts/ }));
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
      await user.click(await screen.findByRole("button", { name: /main\.ts/ }));
      screen.getByRole("button", { name: "New folder" }).focus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("textbox", { name: "New folder name" })).toHaveFocus();
      expect(onOpenFile).not.toHaveBeenCalled();
    });

    it("keeps working after entering a folder and going back", async () => {
      const user = userEvent.setup();
      list();
      render(<FileExplorerView rootDir="/proj" onOpenFile={vi.fn()} />);
      await user.click(await screen.findByRole("button", { name: /src/ }));
      await user.keyboard("{Enter}");
      const inside = await screen.findByRole("button", { name: /app\.tsx/ });
      await user.keyboard("{ArrowDown}");
      expect(inside).toHaveAttribute("data-selected", "true");
      await user.keyboard("{Backspace}");
      await screen.findByRole("button", { name: /main\.ts/ });
      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: /src/ })).toHaveAttribute("data-selected", "true");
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
      await user.click(await screen.findByRole("button", { name: /main\.ts/ }));
      await user.keyboard("{F2}{Escape}");
      expect(screen.getByRole("button", { name: /main\.ts/ })).toHaveFocus();
      await user.keyboard("{F2}z{Enter}");
      await waitFor(() => expect(screen.getByRole("button", { name: /z\.ts/ })).toHaveFocus());
    });
  });
});
