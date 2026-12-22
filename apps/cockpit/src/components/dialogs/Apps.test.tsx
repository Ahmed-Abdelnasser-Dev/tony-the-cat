import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { AppsButton } from "./Apps";

const apps = [
  { id: "vscode", name: "VS Code", command: "code", available: true },
  { id: "docker", name: "Docker Desktop", command: "docker-desktop", available: false },
];

it("opens the project in another app, and shows which ones are missing", async () => {
  const user = userEvent.setup();
  const onLaunch = vi.fn();
  render(<AppsButton projectName="corner-shop" apps={apps} onLaunch={onLaunch} />);
  const button = screen.getByRole("button", { name: "Open in another app" });
  await user.click(button);
  expect(screen.getByRole("menu")).toHaveTextContent("Open corner-shop in");
  expect(screen.getByRole("menuitem", { name: /Docker Desktop.*not installed/ })).toBeDisabled();
  await user.click(screen.getByRole("menuitem", { name: "VS Code" }));
  expect(onLaunch).toHaveBeenCalledWith("vscode");
  expect(screen.queryByRole("menu")).toBeNull();

  await user.click(button);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(onLaunch).toHaveBeenCalledTimes(1);
});
