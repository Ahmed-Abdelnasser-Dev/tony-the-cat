import { useEffect, useRef, useState, type RefObject } from "react";
import { TextLayer, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist";
import { paint, rangesIn } from "./pdfFind";

/** The most a page is drawn at, however far it is zoomed: about 64 MB of pixels. */
const MAX_CANVAS_AREA = 16_000_000;

export interface PageSize {
  width: number;
  height: number;
}

/** Gives the pixels back at once, not when the collector gets to it. */
function release(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/** The screen's pixels in a CSS pixel; changes with the desktop's scale and between screens. */
function usePixelRatio(): number {
  const [ratio, setRatio] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    const screen = window.matchMedia?.(`(resolution: ${ratio}dppx)`);
    const changed = () => setRatio(window.devicePixelRatio || 1);
    screen?.addEventListener("change", changed);
    return () => screen?.removeEventListener("change", changed);
  }, [ratio]);
  return ratio;
}

/** One page of a PDF: its picture, and over it the text that can be selected and found. */
export function PdfPage({
  doc,
  number,
  scale,
  query,
  current,
  reveal,
  onSize,
}: {
  doc: PDFDocumentProxy;
  number: number;
  scale: number;
  query: string;
  /** The match being looked at, when it is on this page. A new object asks to see it again. */
  current: { nth: number } | null;
  /** Set while the current match still has to be scrolled into view. */
  reveal: RefObject<boolean>;
  /** The page's size at scale 1. */
  onSize: (number: number, size: PageSize) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const [drawn, setDrawn] = useState(0);
  const [failed, setFailed] = useState(false);
  const ratio = usePixelRatio();
  const sized = useRef(onSize);
  sized.current = onSize;

  useEffect(() => {
    const el = host.current!;
    return () => {
      el.querySelectorAll("canvas").forEach(release);
      pageRef.current?.cleanup();
    };
  }, []);

  useEffect(() => {
    const sheet = host.current!;
    let cancelled = false;
    let render: ReturnType<PDFPageProxy["render"]> | null = null;
    let layer: TextLayer | null = null;
    let canvas: HTMLCanvasElement | null = null;

    setFailed(false);

    void (async () => {
      const page = await doc.getPage(number);
      if (cancelled) return;
      pageRef.current = page;
      sized.current(number, page.getViewport({ scale: 1 }));

      const viewport = page.getViewport({ scale });
      const sharp = Math.min(
        ratio,
        Math.sqrt(MAX_CANVAS_AREA / (viewport.width * viewport.height))
      );
      canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * sharp);
      canvas.height = Math.floor(viewport.height * sharp);
      // A new canvas each time: the one on screen stays until this one is ready.
      render = page.render({
        canvas,
        viewport,
        transform: sharp === 1 ? undefined : [sharp, 0, 0, sharp, 0, 0],
      });
      await render.promise;
      if (cancelled) return;
      const old = sheet.querySelector("canvas");
      sheet.replaceChildren(canvas);
      if (old) release(old);

      const text = document.createElement("div");
      text.className = "viewer-pdf-text";
      layer = new TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      // Without its text the picture of the page is still worth showing.
      const written = await layer.render().then(() => true, () => false);
      if (cancelled || !written) return;
      sheet.append(text);
      setDrawn((n) => n + 1);
    })().catch(() => {
      if (cancelled) return;
      sheet.querySelectorAll("canvas").forEach(release);
      // Also the one that was being drawn and never got on screen.
      if (canvas) release(canvas);
      sheet.replaceChildren();
      setFailed(true);
    });
    return () => {
      cancelled = true;
      render?.cancel();
      layer?.cancel();
      if (canvas && !canvas.isConnected) release(canvas);
    };
  }, [doc, number, scale, ratio]);

  useEffect(() => {
    const layer = host.current?.querySelector(".viewer-pdf-text");
    if (!layer || !query) return;
    const ranges = rangesIn(layer, query);
    const found = current ? ranges[current.nth] : undefined;
    const clear = paint("pdf-find", ranges);
    const clearCurrent = paint("pdf-find-current", found ? [found] : []);

    const area = host.current!.closest(".viewer-scroll");
    if (found && area && reveal.current) {
      reveal.current = false;
      const at = found.getBoundingClientRect();
      const view = area.getBoundingClientRect();
      if (at.top < view.top || at.bottom > view.bottom) area.scrollTop += at.top - view.top - view.height / 3;
      if (at.left < view.left || at.right > view.right) area.scrollLeft += at.left - view.left - view.width / 3;
    }
    return () => {
      clear();
      clearCurrent();
    };
  }, [drawn, query, current, reveal]);

  // The variables pdf.js sizes its text with.
  const style = {
    "--total-scale-factor": scale,
    "--scale-round-x": "1px",
    "--scale-round-y": "1px",
  } as React.CSSProperties;
  return (
    <>
      <div ref={host} className="viewer-pdf-sheet" style={style} />
      {failed && <p className="viewer-pdf-failed">This page cannot be shown.</p>}
    </>
  );
}
