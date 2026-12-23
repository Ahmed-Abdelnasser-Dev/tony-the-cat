import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCopyOnSelect, setCopyOnSelect } from "../../lib/clipboardSettings";
import { setColorProfile } from "../../lib/colorProfiles";
import { animationsOn, catSoundsOn, setAnimations, setCat, setCatSounds } from "../../lib/lookSettings";
import { api } from "../../types";
import { Tony } from "../cat/Tony";
import { Settings } from "./Settings";

afterEach(() => {
  vi.restoreAllMocks();
  act(() => {
    setCat("brown");
    setColorProfile("tony");
  });
});

const show = (over = {}) => {
  const props = { open: true, theme: "dark" as const, onTheme: vi.fn(), onClose: vi.fn(), ...over };
  render(<Settings {...props} />);
  return { ...props, user: userEvent.setup() };
};

describe("Settings", () => {
  it("renders 4 navigation tabs defaulting to Appearance, and closes on Escape", async () => {
    const { user, onClose } = show();
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    // Not the Close button, whose tooltip would cover the first setting.
    expect(dialog).toHaveFocus();

    const tablist = within(dialog).getByRole("tablist", { name: "Settings sections" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Appearance", "Behavior", "Shortcuts", "About"]);
    expect(within(tablist).getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("changes the appearance mode", async () => {
    const { user, onTheme } = show();
    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(onTheme).toHaveBeenCalledWith("light");
  });

  it("shows all 8 color profiles in Appearance and updates the active profile when clicked", async () => {
    const { user } = show();
    const group = screen.getByRole("radiogroup", { name: "Color profile" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Tony",
      "Cinnamon",
      "Cheese Burger",
      "Yeti",
      "Mochi",
      "Biscuit",
      "Asteroid Destroyer",
      "Tuxedo",
    ]);
    expect(within(group).getByRole("radio", { name: "Tony" })).toHaveAttribute("aria-checked", "true");

    const burger = within(group).getByRole("radio", { name: "Cheese Burger" });
    await user.click(burger);
    expect(burger).toHaveAttribute("aria-checked", "true");
    expect(within(group).getByRole("radio", { name: "Tony" })).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem("tony-profile")).toBe("cheeseburger");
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

  it("switches between Behavior, Shortcuts, and About tabs", async () => {
    const { user } = show();
    const dialog = screen.getByRole("dialog", { name: "Settings" });

    await user.click(within(dialog).getByRole("tab", { name: "Behavior" }));
    expect(within(dialog).getByRole("switch", { name: "Animations" })).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", { name: "Cat sounds" })).toBeInTheDocument();
    expect(within(dialog).getByRole("switch", { name: "Copy terminal text when you select it" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("tab", { name: "Shortcuts" }));
    expect(within(dialog).getByRole("switch", { name: "Keyboard shortcuts" })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("tab", { name: "About" }));
    expect(dialog).toHaveTextContent(/Tony The Cat \d+\.\d+\.\d+/);
    expect(dialog).toHaveTextContent(/workspaces\.toml/);
  });

  it("has switches for animations and cat sounds in Behavior, both on and kept", async () => {
    const { user } = show();
    await user.click(screen.getByRole("tab", { name: "Behavior" }));
    const animations = screen.getByRole("switch", { name: "Animations" });
    const sounds = screen.getByRole("switch", { name: "Cat sounds" });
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
    await user.click(screen.getByRole("tab", { name: "Behavior" }));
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
      const { user } = show();
      await user.click(screen.getByRole("tab", { name: "Behavior" }));
      await vi.waitFor(() => expect(get).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText("Use the graphics card")).toBeNull();
    });

    it("turns off and says when that applies", async () => {
      vi.spyOn(api, "getGraphics").mockResolvedValue({ available: true, on: true, failed: false });
      const set = vi.spyOn(api, "setGraphics").mockResolvedValue(undefined);
      const { user } = show();
      await user.click(screen.getByRole("tab", { name: "Behavior" }));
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
      await user.click(screen.getByRole("tab", { name: "Behavior" }));
      expect(await screen.findByText(reason)).toBeInTheDocument();
      await user.click(await box());
      expect(set).toHaveBeenCalledWith(true);
      expect(await box()).toBeChecked();
      expect(screen.queryByText(reason)).toBeNull();
    });
  });
});
