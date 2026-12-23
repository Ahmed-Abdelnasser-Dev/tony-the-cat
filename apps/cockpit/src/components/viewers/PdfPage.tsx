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

/** One page of a PDF: its picture, and over it the text that can be selected and found. */
export function PdfPage({
  doc,
  number,
  scale,
  query,
  current,
  reveal,
  onSize,
  onError,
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
  onError: (error: unknown) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pageRef = useRef<PDFPageProxy | null>(null);
  const [drawn, setDrawn] = useState(0);
  const callbacks = useRef({ onSize, onError });
  callbacks.current = { onSize, onError };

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

    void (async () => {
      const page = await doc.getPage(number);
      if (cancelled) return;
      pageRef.current = page;
      callbacks.current.onSize(number, page.getViewport({ scale: 1 }));

      const viewport = page.getViewport({ scale });
      const sharp = Math.min(
        window.devicePixelRatio || 1,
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
      await layer.render();
      if (cancelled) return;
      sheet.append(text);
      setDrawn((n) => n + 1);
    })().catch((e) => {
      if (!cancelled) callbacks.current.onError(e);
    });
    return () => {
      cancelled = true;
      render?.cancel();
      layer?.cancel();
      if (canvas && !canvas.isConnected) release(canvas);
    };
  }, [doc, number, scale]);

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
  return <div ref={host} className="viewer-pdf-sheet" style={style} />;
}
