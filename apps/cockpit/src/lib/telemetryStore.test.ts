import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type TelemetrySnapshot } from "../types";
import { setTelemetry, useTelemetry } from "./telemetryStore";

const reading = (cpu_percent: number): TelemetrySnapshot => ({
  cpu_percent,
  ram_used_bytes: 1,
  ram_total_bytes: 2,
  gpu: { status: "unavailable" },
  net_rx_bytes_per_sec: 0,
  net_tx_bytes_per_sec: 0,
  docker: { status: "off" },
  top_processes: [],
});
const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("useTelemetry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reads nothing while nobody shows it", async () => {
    const get = vi.spyOn(api, "getTelemetry").mockResolvedValue(reading(1));
    const { unmount } = renderHook(() => useTelemetry(false));
    await later(10_000);
    expect(get).not.toHaveBeenCalled();
    unmount();
  });

  it("shares one reading every 2 seconds, until the last user leaves", async () => {
    const get = vi.spyOn(api, "getTelemetry").mockResolvedValue(reading(7));
    const a = renderHook(({ on }) => useTelemetry(on), { initialProps: { on: true } });
    const b = renderHook(() => useTelemetry(true));
    await later(0);
    expect(get).toHaveBeenCalledTimes(1);
    expect(a.result.current?.cpu_percent).toBe(7);
    expect(b.result.current?.cpu_percent).toBe(7);
    await later(2000);
    expect(get).toHaveBeenCalledTimes(2);
    a.rerender({ on: false });
    await later(2000);
    expect(get).toHaveBeenCalledTimes(3);
    b.unmount();
    await later(10_000);
    expect(get).toHaveBeenCalledTimes(3);
    a.unmount();
  });

  it("never asks again before a slow answer, not even for a new user", async () => {
    let answer!: (t: TelemetrySnapshot) => void;
    const get = vi
      .spyOn(api, "getTelemetry")
      .mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const first = renderHook(() => useTelemetry(true));
    await later(9000);
    first.unmount();
    const second = renderHook(() => useTelemetry(true));
    await later(9000);
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => answer(reading(9)));
    expect(second.result.current?.cpu_percent).toBe(9);
    await later(2000);
    expect(get).toHaveBeenCalledTimes(2);
    second.unmount();
    await act(async () => answer(reading(9)));
  });

  it("keeps going after a failed reading", async () => {
    const get = vi.spyOn(api, "getTelemetry").mockRejectedValueOnce(new Error("no")).mockResolvedValue(reading(3));
    const { result, unmount } = renderHook(() => useTelemetry(true));
    await later(2000);
    expect(get).toHaveBeenCalledTimes(2);
    expect(result.current?.cpu_percent).toBe(3);
    unmount();
  });

  it("shows a reading from elsewhere to every user", async () => {
    vi.spyOn(api, "getTelemetry").mockResolvedValue(reading(1));
    const a = renderHook(() => useTelemetry(true));
    const b = renderHook(() => useTelemetry(true));
    await later(0);
    act(() => setTelemetry(reading(55)));
    expect(a.result.current?.cpu_percent).toBe(55);
    expect(b.result.current?.cpu_percent).toBe(55);
    a.unmount();
    b.unmount();
  });
});
