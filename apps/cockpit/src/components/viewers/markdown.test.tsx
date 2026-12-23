import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../types";
import MarkdownViewer from "./MarkdownViewer";

vi.mock("../../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../types")>();
  return { ...mod, api: { ...mod.api, readBinaryFile: vi.fn(), openExternalUrl: vi.fn() } };
});

/** Tells the test which images are watched, and lets it bring one near. */
let watched: Element[] = [];
let near: (el: Element) => Promise<void>;

beforeEach(() => {
  vi.clearAllMocks();
  watched = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: unknown[], observer: unknown) => void) {
        near = async (target) => act(async () => callback([{ target, isIntersecting: true }], this));
      }
      observe(el: Element) {
        watched.push(el);
      }
      unobserve(el: Element) {
        watched = watched.filter((w) => w !== el);
      }
      disconnect() {
        watched = [];
      }
    }
  );
  vi.mocked(api.readBinaryFile).mockResolvedValue(new Uint8Array([1]));
  let n = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++n}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const viewer = (content: string, filePath = "/p/docs/a.md") => (
  <MarkdownViewer content={content} filePath={filePath} onEdit={() => {}} />
);

const img = (name: string) => screen.getByRole("img", { name });

describe("Markdown headings", () => {
  it("gets GitHub-style ids, with duplicates numbered", () => {
    render(viewer("# The `Big` Plan, v2!\n\n## Été & après\n\n## Setup\n\n### Setup\n\n# Title"));
    expect(screen.getAllByRole("heading").map((h) => h.id)).toEqual([
      "user-content-the-big-plan-v2",
      "user-content-été--après",
      "user-content-setup",
      "user-content-setup-1",
      "user-content-title",
    ]);
  });

  it("is scrolled to by a #section link, moving only the viewer", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(viewer("[go](#%C3%A9t%C3%A9)\n\n## Été"));
    const area = document.querySelector<HTMLElement>(".viewer-scroll")!;
    area.getBoundingClientRect = () => new DOMRect(0, 100, 400, 300);
    screen.getByRole("heading").getBoundingClientRect = () => new DOMRect(0, 700, 400, 30);
    area.scrollTop = 5;
    await userEvent.click(screen.getByRole("link", { name: "go" }));
    expect(area.scrollTop).toBe(605);
    // It would move the app's own boxes too, which hide what does not fit.
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe("Markdown front matter", () => {
  it("is not shown", () => {
    render(viewer("---\ntitle: Secret\ntags: [a]\n---\n\nBody"));
    expect(document.querySelector(".viewer-prose")!.textContent!.trim()).toBe("Body");
  });

  it("is not confused with a rule at the start", () => {
    render(viewer("---\n\nIntro\n\n---\n\nBody"));
    expect(screen.getByText("Intro")).toBeInTheDocument();
  });
});

describe("Markdown images", () => {
  it("reads a local image only when it comes near, and lets go of it", async () => {
    const view = render(viewer("![one](img/a%20b.png) ![two](/abs/c.svg)"));
    expect(api.readBinaryFile).not.toHaveBeenCalled();
    expect(img("one")).not.toHaveAttribute("src");
    await near(img("one"));
    expect(api.readBinaryFile).toHaveBeenCalledExactlyOnceWith("/p/docs/img/a b.png");
    expect(img("one")).toHaveAttribute("src", "blob:1");
    expect(vi.mocked(URL.createObjectURL).mock.calls[0][0]).toMatchObject({ type: "image/png" });
    await near(img("two"));
    expect(api.readBinaryFile).toHaveBeenLastCalledWith("/abs/c.svg");

    view.rerender(viewer("![three](d.png)"));
    expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([["blob:1"], ["blob:2"]]);
    await near(img("three"));
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith("blob:3");
  });

  it("makes no URL for a read that ends after the viewer closed", async () => {
    const view = render(viewer("![one](a.png)"));
    await near(img("one"));
    vi.mocked(URL.createObjectURL).mockClear();
    let done: (b: Uint8Array<ArrayBuffer>) => void = () => {};
    vi.mocked(api.readBinaryFile).mockReturnValue(new Promise((r) => (done = r)));
    view.rerender(viewer("![two](b.png)"));
    await near(img("two"));
    view.unmount();
    await act(async () => done(new Uint8Array([1])));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("watches at most 50 of them", () => {
    render(viewer(Array.from({ length: 60 }, (_, i) => `![i${i}](${i}.png)`).join("\n\n")));
    expect(watched).toHaveLength(50);
  });

  it("loads web images only when asked", async () => {
    const view = render(viewer('![web](https://example.com/w.png) <img alt="bare" src="//example.com/b.png"> ![in](data:image/png;base64,AA==)'));
    expect(img("web")).not.toHaveAttribute("src");
    expect(img("bare")).not.toHaveAttribute("src");
    expect(img("in")).toHaveAttribute("src", "data:image/png;base64,AA==");
    expect(watched).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Load web images" }));
    expect(img("web")).toHaveAttribute("src", "https://example.com/w.png");
    expect(img("bare")).toHaveAttribute("src", "https://example.com/b.png");
    expect(screen.queryByRole("button", { name: "Load web images" })).toBeNull();

    view.rerender(viewer("![web](https://example.com/w.png)", "/p/docs/other.md"));
    expect(img("web")).not.toHaveAttribute("src");
  });

  it("lets nothing else in the document load by itself", () => {
    render(
      viewer(
        '<picture><source srcset="https://x/a.png"><img alt="p" srcset="https://x/b.png 2x"></picture>\n\n<video poster="https://x/p.png" src="https://x/v.mp4"></video>\n\n<input type="image" src="https://x/i.png">\n\n<table background="https://x/t.png"><tr><td>t</td></tr></table>\n\n<svg><image href="https://x/s.png"/></svg>'
      )
    );
    expect(document.querySelector(".viewer-prose")!.innerHTML).not.toContain("https://x/");
  });

  it("never reads a network share or a link with a scheme", async () => {
    render(viewer('<img alt="unc" src="\\\\host\\share\\a.png"> <img alt="file" src="file:///etc/x.png"> <img alt="encoded" src="%2F%2Fhost/share/a.png"> <img alt="mixed" src="/\\host\\share\\a.png">'));
    expect(watched).toHaveLength(0);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load web images" })).toBeNull());
  });
});
