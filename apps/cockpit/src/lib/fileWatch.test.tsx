import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../types";
import { resetFileWatch, useWatchedPath } from "./fileWatch";

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return { ...mod, api: { ...mod.api, watchPath: vi.fn(), unwatchPath: vi.fn(), onPathsChanged: vi.fn(), checkWatches: vi.fn() } };
});

let emit: (paths: string[]) => void;

beforeEach(() => {
  vi.clearAllMocks();
  resetFileWatch();
  vi.mocked(api.watchPath).mockResolvedValue(true);
  vi.mocked(api.unwatchPath).mockResolvedValue(undefined);
  vi.mocked(api.checkWatches).mockResolvedValue(undefined);
  vi.mocked(api.onPathsChanged).mockImplementation(async (handler) => {
    emit = (paths) => handler({ paths });
    return () => {};
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const watching = async (path: string, onChange: () => unknown) => {
  const hook = renderHook(({ path }) => useWatchedPath(path, onChange), { initialProps: { path } });
  await waitFor(() => expect(api.watchPath).toHaveBeenCalledWith(path));
  return hook;
};

describe("useWatchedPath", () => {
  it("watches the path it shows, hears only of it, and unwatches what it leaves", async () => {
    const onChange = vi.fn();
    const hook = await watching("/a", onChange);

    act(() => emit(["/other"]));
    expect(onChange).not.toHaveBeenCalled();
    act(() => emit(["/a"]));
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));

    hook.rerender({ path: "/b" });
    await waitFor(() => expect(api.unwatchPath).toHaveBeenCalledWith("/a"));
    expect(api.watchPath).toHaveBeenCalledWith("/b");
    hook.unmount();
    await waitFor(() => expect(api.unwatchPath).toHaveBeenCalledWith("/b"));
    expect(api.onPathsChanged).toHaveBeenCalledTimes(1);
  });

  it("looks again when the window gets the focus if the path cannot be watched", async () => {
    vi.mocked(api.watchPath).mockRejectedValue("More than 64 folders are watched");
    const onChange = vi.fn();
    const hook = await watching("/a", onChange);

    await waitFor(() => {
      window.dispatchEvent(new Event("focus"));
      expect(onChange).toHaveBeenCalled();
    });
    hook.unmount();
    onChange.mockClear();
    window.dispatchEvent(new Event("focus"));
    await new Promise((done) => setTimeout(done, 20));
    expect(onChange).not.toHaveBeenCalled();
    // Nothing was watched, so there is nothing to give up.
    expect(api.unwatchPath).not.toHaveBeenCalled();
  });

  it("also looks on focus for a path that is not there yet, and still unwatches it", async () => {
    vi.mocked(api.watchPath).mockResolvedValue(false);
    const onChange = vi.fn();
    const hook = await watching("/a", onChange);

    await waitFor(() => {
      window.dispatchEvent(new Event("focus"));
      expect(onChange).toHaveBeenCalled();
    });
    hook.unmount();
    await waitFor(() => expect(api.unwatchPath).toHaveBeenCalledWith("/a"));
  });

  it("has the watched folders looked for when the window gets the focus", async () => {
    await watching("/a", vi.fn());
    window.dispatchEvent(new Event("focus"));
    expect(api.checkWatches).toHaveBeenCalledTimes(1);
  });

  it("runs one look at a time, rests as long as looking takes, and then looks once more", async () => {
    let finish = () => {};
    const onChange = vi.fn(() => new Promise<void>((done) => (finish = done)));
    await watching("/a", onChange);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });

    act(() => emit(["/a"]));
    act(() => emit(["/a"]));
    act(() => emit(["/a"]));
    expect(onChange).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(100);
      finish();
    });
    await act(() => vi.advanceTimersByTimeAsync(399));
    expect(onChange).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
