import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../types";
import PptxViewer from "./PptxViewer";

/** The files fflate was asked to unpack. */
const unpacked = vi.hoisted(() => [] as string[]);
vi.mock("fflate", async (importOriginal) => {
  const mod = await importOriginal<typeof import("fflate")>();
  return {
    ...mod,
    unzipSync: ((data, opts) =>
      mod.unzipSync(data, {
        filter: (file) => {
          const wanted = opts?.filter?.(file) ?? true;
          if (wanted) unpacked.push(file.name);
          return wanted;
        },
      })) as typeof mod.unzipSync,
  };
});

vi.mock("../../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../types")>();
  return { ...mod, api: { ...mod.api, readBinaryFile: vi.fn(), openPathDefault: vi.fn() } };
});

const slide = (text: string) => strToU8(`<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`);
const rels = (...targets: string[]) =>
  strToU8(`<Relationships>${targets.map((t, i) => `<Relationship Id="r${i}" Target="${t}"/>`).join("")}</Relationships>`);

beforeEach(() => {
  unpacked.length = 0;
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const open = (files: Record<string, Uint8Array>) => {
  vi.mocked(api.readBinaryFile).mockResolvedValue(zipSync(files, { level: 1 }));
  return render(<PptxViewer filePath="/f/deck.pptx" />);
};
const sources = () => screen.queryAllByRole("img").map((i) => i.getAttribute("src"));

describe("PowerPoint viewer", () => {
  it("unpacks only the pictures of the slide shown and lets go of them", async () => {
    const view = open({
      "ppt/slides/slide1.xml": slide("One"),
      "ppt/slides/_rels/slide1.xml.rels": rels("../media/a.png"),
      "ppt/slides/slide2.xml": slide("Two"),
      "ppt/slides/_rels/slide2.xml.rels": rels("/ppt/media/b.jpg", "../media/film.mp4"),
      "ppt/media/a.png": new Uint8Array([1]),
      "ppt/media/b.jpg": new Uint8Array([2]),
      "ppt/media/film.mp4": new Uint8Array([3]),
      "ppt/media/unused.png": new Uint8Array([4]),
      "ppt/theme/theme1.xml": slide("no"),
    });
    await waitFor(() => expect(sources()).toEqual(["blob:1"]));
    expect(unpacked.filter((n) => !/slides\//.test(n))).toEqual(["ppt/media/a.png"]);
    expect(unpacked).not.toContain("ppt/theme/theme1.xml");

    unpacked.length = 0;
    await userEvent.click(screen.getByRole("button", { name: "Next slide" }));
    await waitFor(() => expect(sources()).toEqual(["blob:2"]));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:1");
    expect(unpacked).toEqual(["ppt/media/b.jpg"]);
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:2");
  });

  it("leaves out a picture of more than 25 MB and says so", async () => {
    open({
      "ppt/slides/slide1.xml": slide("One"),
      "ppt/slides/_rels/slide1.xml.rels": rels("../media/huge.png", "../media/a.png"),
      "ppt/media/huge.png": new Uint8Array(25 * 1024 * 1024 + 1),
      "ppt/media/a.png": new Uint8Array([1]),
    });
    expect(await screen.findByText("1 picture over 25 MB is not shown.")).toBeInTheDocument();
    expect(sources()).toEqual(["blob:1"]);
    expect(unpacked).not.toContain("ppt/media/huge.png");
  });

  it("offers the default app for a broken file", async () => {
    vi.mocked(api.readBinaryFile).mockResolvedValue(new Uint8Array([1, 2, 3]));
    render(<PptxViewer filePath="/f/bad.pptx" />);
    expect(await screen.findByText(/invalid zip/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open in default app" })).toBeInTheDocument();
  });
});
