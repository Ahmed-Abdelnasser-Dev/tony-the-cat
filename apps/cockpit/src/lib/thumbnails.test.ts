import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dropThumbnails, hasThumbnail, resetThumbnails, showThumbnail, thumbnailUrl } from "./thumbnails";
import { api, type DirEntryItem } from "../types";

vi.mock("../types", () => ({ api: { thumbnail: vi.fn() } }));

const file = (name: string, size = 100): DirEntryItem => ({
  name,
  path: `/proj/${name}`,
  is_dir: false,
  size_bytes: size,
  modified_ms: 1,
  is_hidden: false,
});

/** The requests the backend has not answered yet, oldest first. */
let pending: { path: string; answer: () => Promise<void>; fail: () => Promise<void> }[] = [];
const flush = () => new Promise((done) => setTimeout(done));
const answerAll = async () => {
  while (pending.length) await pending[0].answer();
};

let made: string[] = [];
let revoked: string[] = [];
const live = () => made.length - revoked.length;
const owner = {};
const show = (name: string, who: object = owner, inView = true) => showThumbnail(who, file(name), () => {}, inView);

beforeEach(() => {
  pending = [];
  made = [];
  revoked = [];
  vi.mocked(api.thumbnail).mockReset().mockImplementation(
    (path) =>
      new Promise((resolve, reject) => {
        const settle = (end: () => void) => async () => {
          pending = pending.filter((p) => p.path !== path);
          end();
          await flush();
        };
        pending.push({
          path,
          answer: settle(() => resolve(new ArrayBuffer(4))),
          fail: settle(() => reject("broken")),
        });
      })
  );
  URL.createObjectURL = () => {
    made.push(`blob:${made.length}`);
    return made[made.length - 1];
  };
  URL.revokeObjectURL = (url) => void revoked.push(url);
});

afterEach(() => resetThumbnails());

describe("thumbnails", () => {
  it("are for pictures that are small enough", () => {
    for (const name of ["a.png", "a.JPG", "a.jpeg", "a.gif", "a.webp", "a.bmp"]) expect(hasThumbnail(file(name))).toBe(true);
    for (const name of ["a.svg", "a.txt", "png"]) expect(hasThumbnail(file(name))).toBe(false);
    expect(hasThumbnail({ ...file("a.png"), is_dir: true })).toBe(false);
    expect(hasThumbnail(file("a.png", 40 * 1024 * 1024 + 1))).toBe(false);
  });

  it("are asked for four at a time, and the tile is told", async () => {
    const changed = vi.fn();
    showThumbnail(owner, file("0.png"), changed, true);
    for (let i = 1; i < 10; i += 1) show(`${i}.png`);
    expect(api.thumbnail).toHaveBeenCalledTimes(4);
    expect(api.thumbnail).toHaveBeenCalledWith("/proj/0.png", 1);
    await pending[0].answer();
    expect(api.thumbnail).toHaveBeenCalledTimes(5);
    expect(changed).toHaveBeenCalled();
    expect(thumbnailUrl(file("0.png"))).toBe("blob:0");
  });

  it("are not asked for once the tile is gone before its turn", async () => {
    const leave = Array.from({ length: 8 }, (_, i) => show(`${i}.png`));
    leave[5]();
    leave[6]();
    await answerAll();
    expect(vi.mocked(api.thumbnail).mock.calls.map(([path]) => path)).toEqual(
      [0, 1, 2, 3, 4, 7].map((i) => `/proj/${i}.png`)
    );
  });

  it("keep at most 200 URLs, revoking the one not shown for longest", async () => {
    for (let i = 0; i < 200; i += 1) {
      const leave = show(`${i}.png`);
      await answerAll();
      leave();
    }
    show("0.png")();
    for (const name of ["a.png", "b.png"]) {
      show(name)();
      // Gone before an answer, but already asked.
      await answerAll();
    }
    expect(live()).toBe(200);
    expect(revoked).toHaveLength(2);
    expect(thumbnailUrl(file("0.png"))).not.toBeNull();
    expect(thumbnailUrl(file("1.png"))).toBeNull();
    expect(thumbnailUrl(file("2.png"))).toBeNull();
  });

  it("never take away what is on screen, nor ask for more than can be kept", async () => {
    const leave = Array.from({ length: 205 }, (_, i) => show(`${i}.png`));
    await answerAll();
    expect(api.thumbnail).toHaveBeenCalledTimes(200);
    expect(revoked).toEqual([]);
    leave[0]();
    await answerAll();
    expect(api.thumbnail).toHaveBeenCalledTimes(201);
    expect(revoked).toEqual(["blob:0"]);
    expect(live()).toBe(200);
  });

  it("are not asked for by a tile that is only drawn", async () => {
    show("a.png", owner, false);
    expect(api.thumbnail).not.toHaveBeenCalled();
    show("a.png");
    await answerAll();
    expect(api.thumbnail).toHaveBeenCalledTimes(1);
  });

  it("keep the URL of a tile that is drawn but out of view", async () => {
    for (let i = 0; i < 200; i += 1) {
      const leave = show(`${i}.png`);
      await answerAll();
      leave();
    }
    show("0.png", owner, false);
    show("1.png", owner, false);
    show("new.png");
    await answerAll();
    expect(revoked).toEqual(["blob:2"]);
  });

  it("show the icon after a failure, without asking again", async () => {
    const leave = show("a.png");
    await pending[0].fail();
    expect(thumbnailUrl(file("a.png"))).toBeNull();
    leave();
    show("a.png");
    expect(api.thumbnail).toHaveBeenCalledTimes(1);
  });

  it("start what another Pane waits for when one goes", async () => {
    const other = {};
    for (let i = 0; i < 200; i += 1) show(`${i}.png`);
    await answerAll();
    show("waiting.png", other);
    expect(api.thumbnail).toHaveBeenCalledTimes(200);
    dropThumbnails(owner);
    expect(api.thumbnail).toHaveBeenCalledTimes(201);
  });

  it("are revoked when their Pane goes, and late answers make none", async () => {
    const other = {};
    show("mine.png");
    show("both.png");
    show("both.png", other);
    await answerAll();
    show("late.png");
    dropThumbnails(owner);
    await answerAll();
    expect(revoked).toEqual(["blob:0"]);
    expect(made).toHaveLength(2);
    expect(thumbnailUrl(file("both.png"))).toBe("blob:1");
    dropThumbnails(other);
    expect(live()).toBe(0);
  });
});
