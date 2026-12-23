import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { meow, purr } from "./catSound";
import { setCatSounds } from "./lookSettings";

const made: FakeContext[] = [];

function node() {
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  return {
    type: "",
    buffer: null as unknown,
    onended: null as (() => void) | null,
    frequency: param(),
    gain: param(),
    Q: param(),
    connect: <T>(to: T) => to,
    start: vi.fn(),
    stop: vi.fn(),
  };
}

class FakeContext {
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  closed = false;
  state = "running";
  resume = vi.fn(() => Promise.resolve());
  sources: ReturnType<typeof node>[] = [];
  constructor() {
    made.push(this);
  }
  private source() {
    const source = node();
    this.sources.push(source);
    return source;
  }
  createOscillator = () => this.source();
  createBufferSource = () => this.source();
  createGain = node;
  createBiquadFilter = node;
  createBuffer = (_channels: number, length: number) => {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  };
  close = () => {
    this.closed = true;
    return Promise.resolve();
  };
  /** The sound has run out. */
  end() {
    for (const source of this.sources) source.onended?.();
  }
}

beforeEach(() => {
  made.length = 0;
  vi.stubGlobal("AudioContext", FakeContext);
  setCatSounds(true);
});
afterEach(() => {
  setCatSounds(true);
  vi.unstubAllGlobals();
});

it.each([
  ["a meow", meow],
  ["a purr", purr],
])("lets the sound device go when %s ends", (_name, sound) => {
  sound();
  expect(made).toHaveLength(1);
  expect(made[0].sources[0].start).toHaveBeenCalled();
  expect(made[0].closed).toBe(false);
  made[0].end();
  expect(made[0].closed).toBe(true);
});

it.each([
  ["a meow", meow],
  ["a purr", purr],
])("asks for the device to run for %s", (_name, sound) => {
  sound();
  expect(made[0].resume).toHaveBeenCalled();
  made[0].end();
});

it.each([
  ["a meow", meow, 660],
  ["a purr", purr, 1300],
])("lets a device that never runs go after the length of %s", (_name, sound, length) => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "AudioContext",
    class extends FakeContext {
      state = "suspended";
    }
  );
  sound();
  vi.advanceTimersByTime(length);
  expect(made[0].closed).toBe(false);
  vi.advanceTimersByTime(500);
  expect(made[0].closed).toBe(true);
  vi.useRealTimers();
});

it("leaves a running device to the end of its sound", () => {
  vi.useFakeTimers();
  purr();
  vi.advanceTimersByTime(5000);
  expect(made[0].closed).toBe(false);
  made[0].end();
  expect(made[0].closed).toBe(true);
  vi.useRealTimers();
});

it("makes nothing when Cat sounds is off", () => {
  setCatSounds(false);
  meow();
  purr();
  expect(made).toHaveLength(0);
});

it("starts nothing while the page is hidden", () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  meow();
  purr();
  expect(made).toHaveLength(0);
  vi.restoreAllMocks();
});

it("never leaves two open", () => {
  meow();
  purr();
  expect(made.map((c) => c.closed)).toEqual([true, false]);
  // The first one's end, arriving late, is not the second one's.
  made[0].end();
  expect(made[1].closed).toBe(false);
  made[1].end();
  expect(made[1].closed).toBe(true);
});

it("is silent without a sound device", () => {
  vi.stubGlobal("AudioContext", undefined);
  expect(() => (meow(), purr())).not.toThrow();
  vi.stubGlobal(
    "AudioContext",
    class {
      constructor() {
        throw new Error("no device");
      }
    }
  );
  expect(() => (meow(), purr())).not.toThrow();
});

it("closes a device that fails half way", () => {
  vi.stubGlobal(
    "AudioContext",
    class extends FakeContext {
      createGain = () => {
        throw new Error("broken");
      };
    }
  );
  expect(() => (meow(), purr())).not.toThrow();
  expect(made).toHaveLength(2);
  expect(made.every((c) => c.closed)).toBe(true);
});
