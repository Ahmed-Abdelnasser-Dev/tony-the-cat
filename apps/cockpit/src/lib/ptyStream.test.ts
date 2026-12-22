import { beforeEach, describe, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { subscribePty, unseenBytes } from "./ptyStream";

const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    const set = listeners.get(name) ?? new Set();
    listeners.set(name, set);
    set.add(cb);
    return () => set.delete(cb);
  }),
}));

const emit = (name: string, payload: unknown) =>
  listeners.get(name)?.forEach((cb) => cb({ payload }));
const count = (name: string) => listeners.get(name)?.size ?? 0;
const handlers = () => ({ onOutput: vi.fn(), onExit: vi.fn() });

describe("unseenBytes", () => {
  // Six bytes that end at position 10 of the output, so they cover positions 5 to 10.
  const bytes = new Uint8Array([5, 6, 7, 8, 9, 10]);

  it("keeps only what the replay did not show", () => {
    expect([...unseenBytes(bytes, 10, 7)]).toEqual([8, 9, 10]);
  });

  it("keeps nothing when all of it was replayed", () => {
    expect(unseenBytes(bytes, 10, 10)).toHaveLength(0);
    expect(unseenBytes(bytes, 10, 25)).toHaveLength(0);
  });

  it("keeps all of it when none was replayed", () => {
    expect([...unseenBytes(bytes, 10, 4)]).toEqual([...bytes]);
    expect([...unseenBytes(bytes, 10, 0)]).toEqual([...bytes]);
  });
});

describe("subscribePty", () => {
  beforeEach(() => {
    listeners.clear();
    vi.mocked(listen).mockClear();
  });

  it("listens once for all panes and hands each pane only its own output", async () => {
    const a = handlers();
    const b = handlers();
    const stopA = await subscribePty("a", a);
    const stopB = await subscribePty("b", b);
    expect(listen).toHaveBeenCalledTimes(2); // one for output, one for exits

    emit("pty-output", { pane_id: "a", data_b64: "eA==" });
    emit("pty-exit", { pane_id: "b", code: 3 });
    expect(a.onOutput).toHaveBeenCalledWith({ pane_id: "a", data_b64: "eA==" });
    expect(a.onExit).not.toHaveBeenCalled();
    expect(b.onOutput).not.toHaveBeenCalled();
    expect(b.onExit).toHaveBeenCalledWith({ pane_id: "b", code: 3 });

    stopA();
    emit("pty-output", { pane_id: "a", data_b64: "eA==" });
    expect(a.onOutput).toHaveBeenCalledTimes(1);
    expect(count("pty-output")).toBe(1);
    stopB();
    await vi.waitFor(() => expect(count("pty-output") + count("pty-exit")).toBe(0));
  });

  it("listens again after the last pane left", async () => {
    (await subscribePty("a", handlers()))();
    const again = handlers();
    const stop = await subscribePty("a", again);
    await vi.waitFor(() => expect(count("pty-output")).toBe(1));
    emit("pty-output", { pane_id: "a", data_b64: "eA==" });
    expect(again.onOutput).toHaveBeenCalledTimes(1);
    stop();
  });

  it("can try again after listening failed", async () => {
    vi.mocked(listen).mockRejectedValueOnce(new Error("no window"));
    await expect(subscribePty("a", handlers())).rejects.toThrow("no window");
    const stop = await subscribePty("a", handlers());
    expect(count("pty-exit")).toBe(1);
    stop();
  });
});
