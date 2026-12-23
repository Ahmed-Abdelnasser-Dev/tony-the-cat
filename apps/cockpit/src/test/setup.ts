import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// A usual window: the sessions list fits beside two panes.
window.innerWidth = 1380;

afterEach(() => {
  cleanup();
});
