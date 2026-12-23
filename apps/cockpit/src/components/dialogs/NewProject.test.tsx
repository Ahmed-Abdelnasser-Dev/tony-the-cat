import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NewProject, type NewProjectProps } from "./NewProject";

function start(over: Partial<NewProjectProps> = {}) {
  const props = { open: true, suggestions: [], onClose: vi.fn(), onCreate: vi.fn().mockResolvedValue(undefined), ...over };
  return { ...props, view: render(<NewProject {...props} />), user: userEvent.setup() };
}
const folder = () => screen.getByRole("textbox", { name: "Folder" });
const name = () => screen.getByRole("textbox", { name: /^Name/ });
const open = () => screen.getByRole("button", { name: "Open project" });

describe("NewProject", () => {
  it("is a dialog that starts in the folder field and closes on Escape", async () => {
    const { user, onClose } = start();
    expect(screen.getByRole("dialog", { name: "New project" })).toHaveAttribute("aria-modal", "true");
    expect(folder()).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks for a folder, and waits while the project opens", async () => {
    let finish!: () => void;
    const { user, onClose } = start({ onCreate: vi.fn(() => new Promise<void>((done) => { finish = done; })) });
    await user.click(open());
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a folder first.");
    expect(folder()).toBeInvalid();
    await user.type(folder(), "/tmp/demo");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Opening..." })).toBeDisabled();
    finish();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("stays open and says why when the folder cannot be opened", async () => {
    const { user, onClose } = start({ onCreate: vi.fn().mockRejectedValue("No such folder") });
    await user.type(folder(), "/nowhere{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("No such folder");
    expect(open()).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("Browse fills in the folder and its name", async () => {
    const { user } = start({ onBrowseFolder: vi.fn().mockResolvedValue("/home/dev/my-picked-repo") });
    await user.click(screen.getByRole("button", { name: "Browse" }));
    expect(folder()).toHaveValue("/home/dev/my-picked-repo");
    expect(name()).toHaveValue("my-picked-repo");
  });

  it("offers the folders it found, and keeps a name that was typed", async () => {
    const { user, onCreate } = start({
      suggestions: [
        { name: "shop", path: "/home/dev/shop", source_root: "/home/dev" },
        { name: "notes", path: "/home/dev/notes", source_root: "/home/dev" },
      ],
    });
    expect(folder()).toHaveValue("/home/dev/shop");
    await user.type(name(), "My notes");
    await user.click(screen.getByRole("button", { name: "/home/dev/notes" }));
    await user.click(open());
    expect(onCreate).toHaveBeenCalledWith("/home/dev/notes", "My notes");
  });
});
