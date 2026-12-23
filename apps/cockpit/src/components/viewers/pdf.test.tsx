import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../types";
import PdfViewer from "./PdfViewer";

const pdf = vi.hoisted(() => ({
  numPages: 100,
  password: null as string | null,
  text: (page: number): string => `page ${page}`,
  width: (_page: number): number => 600,
  params: [] as Record<string, unknown>[],
  destroyed: 0,
  cleaned: [] as number[],
  /** Pages that cannot be drawn, and pages whose text cannot be read. */
  undrawable: [] as number[],
  unreadable: [] as number[],
  /** The pages whose text was asked for, and what each page was drawn on. */
  textRead: [] as number[],
  drawnOn: [] as [number, HTMLCanvasElement][],
}));

vi.mock("pdfjs-dist", () => {
  const getPage = (n: number) =>
    Promise.resolve({
      getViewport: ({ scale }: { scale: number }) => ({ width: pdf.width(n) * scale, height: 800 * scale, scale }),
      render: ({ canvas }: { canvas: HTMLCanvasElement }) => (
        pdf.drawnOn.push([n, canvas]),
        {
          cancel() {},
          promise: pdf.undrawable.includes(n) ? Promise.reject(new Error("bad page")) : Promise.resolve(),
        }
      ),
      streamTextContent: () => pdf.text(n),
      getTextContent: () =>
        pdf.textRead.push(n) && pdf.unreadable.includes(n)
          ? Promise.reject(new Error("bad text"))
          : Promise.resolve({ items: [{ str: pdf.text(n), hasEOL: false }] }),
      cleanup: () => pdf.cleaned.push(n),
    });
  return {
    GlobalWorkerOptions: {},
    PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
    TextLayer: class {
      constructor(private options: { textContentSource: string; container: HTMLElement }) {}
      render() {
        const span = document.createElement("span");
        span.textContent = this.options.textContentSource;
        this.options.container.append(span);
        return Promise.resolve();
      }
      cancel() {}
    },
    getDocument: (params: Record<string, unknown>) => {
      pdf.params.push(params);
      const doc = { numPages: pdf.numPages, getPage };
      let open: (d: unknown) => void = () => {};
      const task = {
        onPassword: null as null | ((update: (p: string) => void, reason: number) => void),
        promise: new Promise((resolve) => (open = resolve)),
        destroy: () => {
          pdf.destroyed += 1;
          return Promise.resolve();
        },
      };
      const ask = (reason: number) =>
        task.onPassword!((given) => (given === pdf.password ? open(doc) : ask(2)), reason);
      queueMicrotask(() => (pdf.password ? ask(1) : open(doc)));
      return task;
    },
  };
});

vi.mock("../../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../types")>();
  return { ...mod, api: { ...mod.api, readBinaryFile: vi.fn(), openPathDefault: vi.fn() } };
});

const highlights = new Map<string, Set<Range>>();
let size: Array<PropertyDescriptor | undefined>;
const SIZES = ["offsetWidth", "offsetHeight", "clientWidth", "clientHeight"] as const;

beforeEach(() => {
  Object.assign(pdf, { numPages: 100, password: null, text: (n: number) => `page ${n}`, width: () => 600, params: [], destroyed: 0, cleaned: [], undrawable: [], unreadable: [], textRead: [], drawnOn: [] });
  vi.mocked(api.readBinaryFile).mockResolvedValue(new Uint8Array([1]));
  // jsdom lays nothing out: the scroll area is 632 x 800.
  size = SIZES.map((key) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, key));
  for (const key of SIZES) {
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => (key.endsWith("Width") ? 632 : 800),
    });
  }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  vi.stubGlobal("devicePixelRatio", 2);
  vi.stubGlobal("Highlight", class extends Set<Range> {});
  highlights.clear();
  Object.defineProperty(CSS, "highlights", { configurable: true, value: highlights });
});

afterEach(() => {
  SIZES.forEach((key, i) => {
    if (size[i]) Object.defineProperty(HTMLElement.prototype, key, size[i]!);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const area = () => document.querySelector(".viewer-pdf") as HTMLElement;
const pages = () => Array.from(document.querySelectorAll<HTMLElement>(".viewer-pdf-page"));
const page = (n: number) => document.querySelector<HTMLElement>(`[data-page="${n}"]`);
const canvas = (n: number) => page(n)?.querySelector("canvas") ?? null;
const field = () => screen.getByRole("textbox", { name: "Page" });

async function open() {
  const view = render(<PdfViewer filePath="/f/a.pdf" />);
  await waitFor(() => expect(canvas(1)).not.toBeNull());
  return view;
}

async function goTo(n: number, lands = n) {
  await userEvent.clear(field());
  await userEvent.type(field(), `${n}{Enter}`);
  fireEvent.scroll(area());
  await waitFor(() => expect(canvas(lands)).not.toBeNull());
}

describe("PDF viewer", () => {
  it("fits the width and draws only the pages near the visible area, sharp on HiDPI", async () => {
    await open();
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fit width" })).toHaveAttribute("aria-pressed", "true");
    expect(pages().length).toBeLessThan(4);
    expect([canvas(1)!.width, canvas(1)!.height]).toEqual([1200, 1600]);
    expect(page(1)!.style.width).toBe("600px");
  });

  it("keeps page 1 in the middle of the pane when a later page is wider", async () => {
    pdf.width = (n) => (n === 2 ? 800 : 600);
    await open();
    await waitFor(() => expect(canvas(2)).not.toBeNull());
    expect(page(1)!.style.left).toBe("0px");
    expect((document.querySelector(".viewer-pdf-column") as HTMLElement).style.width).toBe("800px");
    await userEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    // 480 wide in the 600 there are.
    expect(parseFloat(page(1)!.style.left)).toBeCloseTo(60, -1);
  });

  it("selects the whole page number on a click, so that typing replaces it", async () => {
    await open();
    const input = field() as HTMLInputElement;
    fireEvent.focus(input);
    // A click would put the caret back when the button comes up.
    expect(fireEvent.mouseUp(input)).toBe(false);
  });

  it("caps a canvas at 16 megapixels", async () => {
    vi.stubGlobal("devicePixelRatio", 8);
    await open();
    const area = canvas(1)!.width * canvas(1)!.height;
    expect(area).toBeLessThanOrEqual(16_000_000);
    expect(area).toBeGreaterThan(15_900_000);
  });

  it("takes the character maps, fonts and decoders from the app itself", async () => {
    await open();
    const local = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;
    expect(pdf.params[0]).toMatchObject({
      cMapUrl: local("cmaps"),
      cMapPacked: true,
      standardFontDataUrl: local("standard_fonts"),
      wasmUrl: local("wasm"),
    });
  });

  it("goes to a typed page and releases the ones left behind", async () => {
    const view = await open();
    const first = canvas(1)!;
    await goTo(50);
    expect(area().scrollTop).toBe(49 * 812);
    expect(field()).toHaveValue("50");
    expect(screen.getByText("of 100")).toBeInTheDocument();
    expect(page(1)).toBeNull();
    expect([first.width, first.height]).toEqual([0, 0]);
    expect(pdf.cleaned).toContain(1);
    await goTo(1000, 100);
    expect(field()).toHaveValue("100");
    view.unmount();
    expect(pdf.destroyed).toBe(1);
  });

  it("follows the page while scrolling", async () => {
    await open();
    area().scrollTop = 3 * 812;
    fireEvent.scroll(area());
    expect(field()).toHaveValue("4");
  });

  it("zooms, staying on the page, and goes back to fit width", async () => {
    await open();
    await goTo(50);
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("94%")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fit width" })).toHaveAttribute("aria-pressed", "false");
    expect(area().scrollTop).toBe(49 * 1012);
    expect(field()).toHaveValue("50");
    await waitFor(() => expect(canvas(50)!.width).toBe(1500));
    await userEvent.click(screen.getByRole("button", { name: "Fit width" }));
    expect(screen.getByText("75%")).toBeInTheDocument();
  });

  it("finds text with Ctrl+F, counts it and steps through it", async () => {
    pdf.text = (n) => (n === 3 || n === 60 ? "a Whisker here" : `page ${n}`);
    await open();
    fireEvent.keyDown(area(), { key: "f", ctrlKey: true });
    const input = screen.getByRole("textbox", { name: "Find in PDF" });
    expect(input).toHaveFocus();
    await userEvent.type(input, "whisker");
    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    fireEvent.scroll(area()); // jsdom does not send it for a changed scrollTop.
    await waitFor(() => expect(page(3)).not.toBeNull());
    await waitFor(() => expect([...highlights.get("pdf-find-current")!].map(String)).toEqual(["Whisker"]));

    await userEvent.keyboard("{Enter}");
    expect(screen.getByText("2 of 2")).toBeInTheDocument();
    fireEvent.scroll(area()); // jsdom does not send it for a changed scrollTop.
    await waitFor(() => expect(page(60)).not.toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(screen.getByText("2 of 2")).toBeInTheDocument();

    await userEvent.type(input, "zzz");
    expect(await screen.findByText("No results")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Find in PDF" })).toBeNull();
    expect(highlights.get("pdf-find")!.size).toBe(0);
    expect(area()).toHaveFocus();
  });

  it("scrolls back to the only match when asked for the next one", async () => {
    pdf.text = () => "one Whisker";
    pdf.numPages = 1;
    // The match is far below the 800 high view.
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 1500, 50, 10));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 632, 800));
    await open();
    fireEvent.keyDown(area(), { key: "f", ctrlKey: true });
    await userEvent.type(screen.getByRole("textbox", { name: "Find in PDF" }), "whisker");
    await waitFor(() => expect(area().scrollTop).toBeGreaterThan(1000));
    area().scrollTop = 0;
    await userEvent.keyboard("{Enter}");
    expect(area().scrollTop).toBeGreaterThan(1000);
  });

  it("says which page cannot be drawn and keeps the others", async () => {
    pdf.undrawable = [2];
    await open();
    await waitFor(() => expect(page(2)).toHaveTextContent("This page cannot be shown."));
    expect(canvas(1)).not.toBeNull();
    expect(page(1)).not.toHaveTextContent("cannot");
    expect(field()).toBeInTheDocument();
    // What it was to be drawn on gives its pixels back.
    const failed = pdf.drawnOn.filter(([number]) => number === 2).map(([, canvas]) => canvas.width);
    expect(failed).toEqual([0]);
  });

  it("searches the other pages when one cannot be read, and tries it again later", async () => {
    pdf.numPages = 3;
    pdf.text = () => "Whisker";
    pdf.unreadable = [2];
    await open();
    fireEvent.keyDown(area(), { key: "f", ctrlKey: true });
    const input = screen.getByRole("textbox", { name: "Find in PDF" });
    await userEvent.type(input, "whisker");
    expect(await screen.findByText("1 of 2")).toBeInTheDocument();
    pdf.unreadable = [];
    pdf.textRead = [];
    await userEvent.type(input, "{Backspace}");
    expect(await screen.findByText("1 of 3")).toBeInTheDocument();
    // The text of the others was kept.
    expect(pdf.textRead).toEqual([2]);
  });

  it("draws again when the screen's pixel ratio changes", async () => {
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (query: string) => ({
      media: query,
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    }));
    const view = await open();
    expect(canvas(1)!.width).toBe(1200);
    vi.stubGlobal("devicePixelRatio", 1);
    act(() => [...listeners].forEach((f) => f()));
    await waitFor(() => expect(canvas(1)!.width).toBe(600));
    view.unmount();
    expect(listeners.size).toBe(0);
  });

  it("asks for the password of a protected file", async () => {
    pdf.password = "tuna";
    render(<PdfViewer filePath="/f/locked.pdf" />);
    const input = await screen.findByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.type(input, "milk{Enter}");
    expect(screen.getByText("Wrong password.")).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText("Password"));
    await userEvent.type(screen.getByLabelText("Password"), "tuna");
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(canvas(1)).not.toBeNull());
  });

  it("offers the default app for a file it cannot read", async () => {
    vi.mocked(api.readBinaryFile).mockRejectedValue("File exceeds 25 MB limit");
    await act(async () => void render(<PdfViewer filePath="/f/huge.pdf" />));
    expect(screen.getByText(/File exceeds 25 MB limit/)).toBeInTheDocument();
  });
});

describe("PDF place", () => {
  const openFor = async (paneId: string) => {
    const view = render(<PdfViewer paneId={paneId} filePath="/f/a.pdf" />);
    await waitFor(() => expect(pages().length).toBeGreaterThan(0));
    return view;
  };

  it("comes back to the page and zoom of its Pane", async () => {
    const first = await openFor("place");
    await goTo(7);
    await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    const top = area().scrollTop;
    first.unmount();

    await openFor("place");
    // jsdom does not say that setting `scrollTop` scrolled.
    fireEvent.scroll(area());
    await waitFor(() => expect(canvas(7)).not.toBeNull());
    expect(field()).toHaveValue("7");
    expect(screen.getByText("94%")).toBeInTheDocument();
    expect(area().scrollTop).toBeCloseTo(top, 0);
  });

  it("keeps them when the file is read again, and lets go of the old document", async () => {
    const view = await openFor("reload");
    await goTo(7);
    const top = area().scrollTop;

    view.rerender(<PdfViewer paneId="reload" filePath="/f/a.pdf" version={1} />);

    await waitFor(() => expect(pdf.destroyed).toBe(1));
    expect(field()).toHaveValue("7");
    expect(area().scrollTop).toBe(top);
    view.unmount();
    expect(pdf.destroyed).toBe(2);
  });
});
