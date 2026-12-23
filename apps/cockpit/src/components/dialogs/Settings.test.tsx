import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCopyOnSelect, setCopyOnSelect } from "../../lib/clipboardSettings";
import { animationsOn, catSoundsOn, setAnimations, setCat, setCatSounds } from "../../lib/lookSettings";
import { api } from "../../types";
import { Tony } from "../cat/Tony";
import { Settings } from "./Settings";

afterEach(() => {
  vi.restoreAllMocks();
  act(() => setCat("brown"));
});

const show = (over = {}) => {
  const props = { open: true, theme: "dark" as const, onTheme: vi.fn(), onClose: vi.fn(), ...over };
  render(<Settings {...props} />);
  return { ...props, user: userEvent.setup() };
};

describe("Settings", () => {
  it("has every setting, and closes on Escape", async () => {
    const { user, onClose } = show();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // Not the Close button, whose tooltip would cover the first setting.
    expect(dialog).toHaveFocus();
    expect(within(dialog).getByRole("switch", { name: "Keyboard shortcuts" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(/Tony The Cat \d+\.\d+\.\d+/);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("changes the appearance", async () => {
    const { user, onTheme } = show();
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(onTheme).toHaveBeenCalledWith("light");
  });

  it("shows the three cats, and the chosen one is used at once and after a restart", async () => {
    render(<div data-testid="corner"><Tony mood="calm" width={56} /></div>);
    const { user } = show();
    const cats = within(screen.getByRole("radiogroup", { name: "Cat" })).getAllByRole("radio");
    expect(cats.map((c) => c.textContent)).toEqual(["Tony", "Asteroid Destroyer", "Black and white"]);
    expect(cats.map((c) => c.querySelector("svg")?.dataset.cat)).toEqual(["brown", "gray", "bw"]);
    expect(cats[0]).toBeChecked();
    cats[0].focus();
    await user.keyboard("{ArrowRight}");
    expect(cats[1]).toBeChecked();
    expect(cats[1]).toHaveFocus();
    expect(screen.getByTestId("corner").querySelector("svg")).toHaveAttribute("data-cat", "gray");
    expect(localStorage.getItem("tony-cat")).toBe("gray");
  });

  it("has switches for animations and cat sounds below the cat choice, both on and kept", async () => {
    const { user } = show();
    const cats = screen.getByRole("radiogroup", { name: "Cat" });
    const animations = screen.getByRole("switch", { name: "Animations" });
    const sounds = screen.getByRole("switch", { name: "Cat sounds" });
    expect(cats.compareDocumentPosition(animations)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(animations.compareDocumentPosition(sounds)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(animations).toBeChecked();
    expect(sounds).toBeChecked();
    await user.click(animations);
    await user.click(sounds);
    expect(animations).not.toBeChecked();
    expect(sounds).not.toBeChecked();
    expect([animationsOn(), catSoundsOn()]).toEqual([false, false]);
    expect([localStorage.getItem("tony-animations"), localStorage.getItem("tony-cat-sounds")]).toEqual(["off", "off"]);
    act(() => {
      setAnimations(true);
      setCatSounds(true);
    });
  });

  it("copies terminal text when it is selected, or not", async () => {
    const { user } = show();
    const copy = screen.getByRole("switch", { name: "Copy terminal text when you select it" });
    expect(copy).toBeChecked();
    await user.click(copy);
    expect(getCopyOnSelect()).toBe(false);
    act(() => setCopyOnSelect(true));
  });

  describe("graphics card", () => {
    const box = () => screen.findByRole("switch", { name: "Use the graphics card" });

    it("is hidden where Tony does not make the choice", async () => {
      const get = vi.spyOn(api, "getGraphics").mockResolvedValue({ available: false, on: false, failed: false });
      show();
      await vi.waitFor(() => expect(get).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText("Use the graphics card")).toBeNull();
    });

    it("turns off and says when that applies", async () => {
      vi.spyOn(api, "getGraphics").mockResolvedValue({ available: true, on: true, failed: false });
      const set = vi.spyOn(api, "setGraphics").mockResolvedValue(undefined);
      const { user } = show();
      expect(await box()).toBeChecked();
      expect(screen.getByText("Changes apply the next time Tony starts.")).toBeInTheDocument();
      await user.click(await box());
      expect(set).toHaveBeenCalledWith(false);
      expect(await box()).not.toBeChecked();
    });

    it("explains a failed start until it is turned on again", async () => {
      vi.spyOn(api, "getGraphics").mockResolvedValue({ available: true, on: false, failed: true });
      const set = vi.spyOn(api, "setGraphics").mockResolvedValue(undefined);
      const reason = "Turned off because Tony did not start properly last time.";
      const { user } = show();
      expect(await screen.findByText(reason)).toBeInTheDocument();
      await user.click(await box());
      expect(set).toHaveBeenCalledWith(true);
      expect(await box()).toBeChecked();
      expect(screen.queryByText(reason)).toBeNull();
    });
  });
});
