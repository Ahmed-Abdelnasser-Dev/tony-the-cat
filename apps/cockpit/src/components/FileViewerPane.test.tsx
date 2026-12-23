import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { zipSync, strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileViewerPane } from "./FileViewerPane";
import { api } from "../types";

vi.mock("mammoth", () => ({
  default: {
    convertToHtml: vi.fn(),
  },
}));

vi.mock("../types", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../types")>();
  return {
    ...mod,
    api: {
      ...mod.api,
      readTextFile: vi.fn(),
      readBinaryFile: vi.fn(),
      readSpreadsheet: vi.fn(),
      authorizeMediaPath: vi.fn(),
      revokeMediaPath: vi.fn().mockResolvedValue(undefined),
      openExternalUrl: vi.fn().mockResolvedValue(undefined),
      openPathDefault: vi.fn().mockResolvedValue(undefined),
      draftLoad: vi.fn().mockResolvedValue(null),
      draftSave: vi.fn().mockResolvedValue(undefined),
      draftClear: vi.fn().mockResolvedValue(undefined),
    },
  };
});

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

describe("FileViewerPane", () => {
  let createObjectURL: ReturnType<typeof vi.spyOn>;
  let revokeObjectURL: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-url");
    revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });

  it("renders SVG safely via <img src=blob:> without script execution, revokes URL, and toggles to Edit code", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readTextFile).mockResolvedValue({
      content: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect/></svg>',
      version: "v1",
      line_ending: "lf",
      mixed_endings: false,
    });

    const { container, unmount } = render(
      <FileViewerPane workspaceId="ws1" filePath="/proj/logo.svg" />
    );

    const img = await screen.findByRole("img", { name: "logo.svg" });
    expect(img).toHaveAttribute("src", "blob:mock-url");
    expect(container.querySelector("script")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit code" }));
    expect(await screen.findByRole("textbox", { name: "File editor" })).toBeInTheDocument();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");

    unmount();
  });

  it("sanitizes untrusted HTML in Markdown preview and toggles to Edit markdown", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readTextFile).mockResolvedValue({
      content: '# Hello\n\n<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>',
      version: "v1",
      line_ending: "lf",
      mixed_endings: false,
    });

    const { container } = render(
      <FileViewerPane workspaceId="ws1" filePath="/proj/README.md" />
    );

    expect(await screen.findByRole("heading", { name: "Hello" })).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    const img = container.querySelector("img");
    expect(img?.getAttribute("onerror")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Edit markdown" }));
    expect(await screen.findByRole("textbox", { name: "File editor" })).toBeInTheDocument();
  });

  it("sanitizes DOCX converted HTML via DOMPurify", async () => {
    const mammoth = (await import("mammoth")).default;
    vi.mocked(mammoth.convertToHtml).mockResolvedValue({
      value: '<p>Quarterly Report</p><script>alert("xss")</script><img src="x" onerror="bad()">',
      messages: [],
    });
    vi.mocked(api.readBinaryFile).mockResolvedValue({
      data_b64: btoa("fake-docx"),
      size_bytes: 9,
      mime_hint: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    const { container } = render(
      <FileViewerPane workspaceId="ws1" filePath="/proj/report.docx" />
    );

    expect(await screen.findByText("Quarterly Report")).toBeInTheDocument();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")?.getAttribute("onerror")).toBeNull();
  });

  it("renders CSV table and toggles to Edit raw", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readTextFile).mockResolvedValue({
      content: "Name,Score\nTony,100\nMochi,95\n",
      version: "v1",
      line_ending: "lf",
      mixed_endings: false,
    });

    render(<FileViewerPane workspaceId="ws1" filePath="/proj/scores.csv" />);
    expect(await screen.findByText("Tony")).toBeInTheDocument();
    expect(screen.getByText("Mochi")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit raw" }));
    expect(await screen.findByRole("textbox", { name: "File editor" })).toBeInTheDocument();
  });

  it("opens a media stream on mount and revokes it on unmount for VideoViewer", async () => {
    vi.mocked(api.authorizeMediaPath).mockResolvedValue("http://127.0.0.1:4567/tok-123");

    const { container, unmount } = render(
      <FileViewerPane workspaceId="ws1" filePath="/proj/demo.mp4" />
    );

    await waitFor(() => {
      const video = container.querySelector("video");
      expect(video).not.toBeNull();
      expect(video).toHaveAttribute("src", "http://127.0.0.1:4567/tok-123");
    });

    unmount();
    expect(api.revokeMediaPath).toHaveBeenCalledWith("http://127.0.0.1:4567/tok-123");
  });

  it("renders fallback card with Open in default app for oversized (>25 MB) binary files", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readBinaryFile).mockRejectedValue("File exceeds 25 MB limit");

    render(<FileViewerPane workspaceId="ws1" filePath="/proj/huge.png" />);
    expect(await screen.findByText(/File exceeds 25 MB limit/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open in default app" }));
    expect(api.openPathDefault).toHaveBeenCalledWith("/proj/huge.png");
  });

  it("renders Excel sheet tabs, rows, and truncation notice", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readSpreadsheet).mockResolvedValue({
      sheets: [
        {
          name: "Summary",
          rows: [
            ["Item", "Cost"],
            ["Treats", "12"],
          ],
          total_rows: 5000,
          truncated: true,
        },
        {
          name: "Details",
          rows: [
            ["Note"],
            ["Extra details"],
          ],
          total_rows: 2,
          truncated: false,
        },
      ],
    });

    render(<FileViewerPane workspaceId="ws1" filePath="/proj/budget.xlsx" />);
    expect(await screen.findByText("Treats")).toBeInTheDocument();
    expect(screen.getByText(/Showing first 2 of 5,000 rows/)).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByText("Extra details")).toBeInTheDocument();
  });

  it("extracts slide text from PPTX archive and provides Open in default app", async () => {
    const user = userEvent.setup();
    const pptxZip = zipSync({
      "ppt/slides/slide1.xml": strToU8(
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Welcome to Tony</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
      ),
    });
    vi.mocked(api.readBinaryFile).mockResolvedValue({
      data_b64: bytesToBase64(pptxZip),
      size_bytes: pptxZip.byteLength,
      mime_hint: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });

    render(<FileViewerPane workspaceId="ws1" filePath="/proj/deck.pptx" />);
    expect(await screen.findByText("Welcome to Tony")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open in default app" }));
    expect(api.openPathDefault).toHaveBeenCalledWith("/proj/deck.pptx");
  });

  const textFile = (content: string) =>
    vi.mocked(api.readTextFile).mockResolvedValue({
      content,
      version: "v1",
      line_ending: "lf",
      mixed_endings: false,
    });

  describe("Markdown links", () => {
    const open = async (md: string) => {
      textFile(md);
      const onOpenFile = vi.fn();
      render(<FileViewerPane workspaceId="ws1" filePath="/proj/docs/a.md" onOpenFile={onOpenFile} />);
      // fireEvent returns false when the click was stopped from navigating.
      return { onOpenFile, stayed: !fireEvent.click(await screen.findByRole("link")) };
    };

    it("opens web links in the browser instead of replacing the app", async () => {
      const { stayed } = await open("[web](https://example.com/x)");
      expect(stayed).toBe(true);
      expect(api.openExternalUrl).toHaveBeenCalledWith("https://example.com/x");
    });

    it("opens relative links as files in Tony", async () => {
      const { stayed, onOpenFile } = await open("[guide](../my%20guide.md#top)");
      expect(stayed).toBe(true);
      expect(onOpenFile).toHaveBeenCalledWith("/proj/my guide.md");
      expect(api.openExternalUrl).not.toHaveBeenCalled();
    });

    it("stops links it does not know", async () => {
      const { stayed, onOpenFile } = await open("[mail](mailto:a@example.com)");
      expect(stayed).toBe(true);
      expect(onOpenFile).not.toHaveBeenCalled();
    });
  });

  it("does not let a Markdown file restyle the app", async () => {
    textFile('# Hi\n\n<style>.explorer-bar{color:red}</style>\n\n<div class="ui-veil" style="position:fixed">x</div>\n\n<form action="/x"><button>go</button></form>');
    const { container } = render(<FileViewerPane workspaceId="ws1" filePath="/proj/a.md" />);
    await screen.findByRole("heading", { name: "Hi" });
    const doc = container.querySelector(".viewer-prose")!;
    expect(doc.querySelector("style, form, [style], [class]")).toBeNull();
  });

  describe("unsaved text in files with a preview", () => {
    it("shows a restored draft in the preview and says it is unsaved", async () => {
      textFile("# On disk");
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "# My draft", file_changed: false });
      const onDirtyChange = vi.fn();
      render(<FileViewerPane workspaceId="ws1" filePath="/proj/a.md" onDirtyChange={onDirtyChange} />);
      expect(await screen.findByRole("heading", { name: "My draft" })).toBeInTheDocument();
      expect(screen.getByText("Restored unsaved changes")).toBeInTheDocument();
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    });

    it("stays unsaved when going from the editor back to the preview", async () => {
      const user = userEvent.setup();
      textFile("# On disk");
      vi.mocked(api.draftLoad).mockResolvedValueOnce({ content: "# My draft", file_changed: false });
      const onDirtyChange = vi.fn();
      render(<FileViewerPane workspaceId="ws1" filePath="/proj/a.md" onDirtyChange={onDirtyChange} />);
      await user.click(await screen.findByRole("button", { name: "Edit markdown" }));
      await screen.findByRole("textbox", { name: "File editor" });
      await user.click(screen.getByRole("button", { name: "Preview" }));
      expect(await screen.findByRole("heading", { name: "My draft" })).toBeInTheDocument();
      expect(onDirtyChange).toHaveBeenLastCalledWith(true);
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });
  });

  it("offers the default app for a file that is not text", async () => {
    vi.mocked(api.readTextFile).mockRejectedValue("file is not valid UTF-8 text");
    render(<FileViewerPane workspaceId="ws1" filePath="/proj/blob.xyz" />);
    expect(await screen.findByRole("button", { name: "Open in default app" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "File editor" })).toBeNull();
  });

  it("shows slides in the order of the presentation, not of the file names", async () => {
    const slide = (text: string) => strToU8(`<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`);
    const rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const zip = zipSync({
      "ppt/presentation.xml": strToU8(`<p:presentation xmlns:p="p" xmlns:r="${rels}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`),
      "ppt/_rels/presentation.xml.rels": strToU8('<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>'),
      "ppt/slides/slide1.xml": slide("Shown second"),
      "ppt/slides/slide2.xml": slide("Shown first"),
    });
    vi.mocked(api.readBinaryFile).mockResolvedValue({ data_b64: bytesToBase64(zip), size_bytes: 1, mime_hint: "" });
    render(<FileViewerPane workspaceId="ws1" filePath="/proj/deck.pptx" />);
    expect(await screen.findByText("Shown first")).toBeInTheDocument();
    expect(screen.getByText("Slide 1")).toBeInTheDocument();
  });

  it("zooms an image by its size, so scrolling reaches every edge", async () => {
    const user = userEvent.setup();
    vi.mocked(api.readBinaryFile).mockResolvedValue({ data_b64: btoa("x"), size_bytes: 1, mime_hint: "image/png" });
    render(<FileViewerPane workspaceId="ws1" filePath="/proj/pic.png" />);
    const img = await screen.findByRole("img", { name: "pic.png" });
    Object.defineProperties(img, { naturalWidth: { value: 1600 }, naturalHeight: { value: 1200 } });
    fireEvent.load(img);
    await user.click(screen.getByRole("button", { name: "100%" }));
    expect(img).toHaveStyle({ width: "1600px", maxWidth: "none" });
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(img).toHaveStyle({ width: "2000px" });
    expect(img.style.transform).toBe("");
  });
});
