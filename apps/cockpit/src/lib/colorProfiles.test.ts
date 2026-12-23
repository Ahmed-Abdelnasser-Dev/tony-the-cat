import { describe, expect, it, beforeEach } from "vitest";
import { COLOR_PROFILES, applyColorProfile, setColorProfile } from "./colorProfiles";

describe("colorProfiles", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.profile;
    setColorProfile("tony");
    localStorage.clear();
  });

  it("exposes all 8 pet-named profiles", () => {
    expect(COLOR_PROFILES.map((p) => p.id)).toEqual([
      "tony", "cinnamon", "cheeseburger", "yeti", "mochi", "biscuit", "asteroid", "tuxedo",
    ]);
    expect(COLOR_PROFILES.find((p) => p.id === "cheeseburger")?.name).toBe("Cheese Burger");
    expect(COLOR_PROFILES.find((p) => p.id === "asteroid")?.name).toBe("Asteroid Destroyer");
  });

  it("persists selection and sets data-profile on html", () => {
    setColorProfile("cheeseburger");
    expect(localStorage.getItem("tony-profile")).toBe("cheeseburger");
    applyColorProfile("cheeseburger");
    expect(document.documentElement.dataset.profile).toBe("cheeseburger");
    applyColorProfile("tony");
    expect(document.documentElement.dataset.profile).toBeUndefined();
  });
});
