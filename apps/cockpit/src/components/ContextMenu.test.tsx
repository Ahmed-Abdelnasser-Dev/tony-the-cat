import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../types";
import { getNews } from "../lib/news";
import { ContextMenu } from "./ContextMenu";
import { EditMenu } from "./EditMenu";
import { FileExplorerView } from "./PaneViews";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      clipboardReadPaste: vi.fn(),
      clipboardWriteText: vi.fn(),
      listDirEntries: vi.fn(),
      revealPath: vi.fn(),
    },
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.clipboardWriteText).mockResolvedValue(undefined);
});

it("works with the keyboard, skips disabled items and keeps keys from the page behind", () => {
  const onSelect = vi.fn();
  const onClose = vi.fn();
  const behind = vi.fn();
  document.addEventListener("keydown", behind);
  render(
    <ContextMenu
      label="Test"
      at={{ x: 1, y: 1 }}
      onClose={onClose}
      items={[
        { label: "Off", disabled: true, onSelect: vi.fn() },
        { label: "One", onSelect: vi.fn() },
        { label: "Two", onSelect },
      ]}
    />
  );
  fireEvent.keyDown(document.body, { key: "ArrowDown" });
  fireEvent.keyDown(document.body, { key: "ArrowDown" });
  fireEvent.keyDown(document.body, { key: "Enter" });
  document.removeEventListener("keydown", behind);
  expect(onSelect).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(behind).not.toHaveBeenCalled();
});

function Form() {
  const [value, setValue] = useState("hello world");
  return (
    <>
      <input aria-label="field" value={value} onChange={(e) => setValue(e.target.value)} />
      <output>{value}</output>
      <p>plain</p>
      <EditMenu />
    </>
  );
}

const openOn = (start: number, end: number) => {
  const field = screen.getByLabelText<HTMLInputElement>("field");
  field.focus();
  field.setSelectionRange(start, end);
  fireEvent.contextMenu(field);
  return field;
};

it("cuts, and pastes over the selection of a text field", async () => {
  render(<Form />);
  openOn(0, 6);
  fireEvent.click(screen.getByRole("menuitem", { name: /Cut/ }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("world"));
  expect(api.clipboardWriteText).toHaveBeenCalledWith("hello ");

  vi.mocked(api.clipboardReadPaste).mockResolvedValue({ kind: "text", text: "W" });
  openOn(0, 1);
  fireEvent.click(screen.getByRole("menuitem", { name: /Paste/ }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("World"));
  expect(api.clipboardReadPaste).toHaveBeenCalledWith(false);
});

it("keeps the text when cutting could not copy it", async () => {
  vi.mocked(api.clipboardWriteText).mockRejectedValue(new Error("busy"));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  render(<Form />);
  const field = openOn(0, 5);
  fireEvent.click(screen.getByRole("menuitem", { name: /Cut/ }));
  await waitFor(() => expect(getNews()).toEqual({ kind: "bad", text: "Copy failed" }));
  expect(field.value).toBe("hello world");
});

it("shows no menu, and not the webview's own either, where there is nothing to act on", () => {
  render(<Form />);
  expect(fireEvent.contextMenu(screen.getByText("plain"))).toBe(false);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("copies the path of a file from the File Explorer", async () => {
  vi.mocked(api.listDirEntries).mockResolvedValue([
    { name: "a.ts", path: "/w/src/a.ts", is_dir: false, size_bytes: 1 },
  ] as Awaited<ReturnType<typeof api.listDirEntries>>);
  render(<FileExplorerView rootDir="/w" onOpenFile={vi.fn()} />);
  const pick = async (name: string) => {
    fireEvent.contextMenu(await screen.findByRole("button", { name: /a\.ts/ }));
    fireEvent.click(screen.getByRole("menuitem", { name }));
  };
  await pick("Copy path");
  expect(api.clipboardWriteText).toHaveBeenLastCalledWith("/w/src/a.ts");
  await pick("Copy relative path");
  expect(api.clipboardWriteText).toHaveBeenLastCalledWith("src/a.ts");
});
