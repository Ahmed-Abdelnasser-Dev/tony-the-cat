import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, ZoomIn, ZoomOut } from "lucide-react";
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { IconButton } from "../ui";
import { pageKeys, ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";

GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export default function PdfViewer({ filePath }: { filePath: string }) {
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [scale, setScale] = useState(1.2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof getDocument> | null = null;
    setLoading(true);
    setError(null);
    setNumPages(0);
    setPageNum(1);
    docRef.current = null;

    api
      .readBinaryFile(filePath)
      .then(async (data) => {
        if (cancelled) return;
        loadingTask = getDocument({ data });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        docRef.current = doc;
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch((e) => {
        if (!cancelled) {
          setError(String(e));
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      docRef.current = null;
      if (loadingTask) void loadingTask.destroy();
    };
  }, [filePath]);

  useEffect(() => {
    const doc = docRef.current;
    const canvas = canvasRef.current;
    if (!doc || !canvas || numPages === 0) return;

    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    void doc
      .getPage(pageNum)
      .then(async (page) => {
        if (cancelled) return;
        const viewport = page.getViewport({ scale });
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        renderTask = page.render({ canvas, canvasContext: ctx, viewport });
        await renderTask.promise;
      })
      .catch((e) => {
        if (!cancelled && String(e) !== "RenderingCancelledException") {
          setError(String(e));
        }
      });

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [numPages, pageNum, scale]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <IconButton
          small
          label="Previous page"
          disabled={pageNum <= 1}
          onClick={() => setPageNum((p) => Math.max(1, p - 1))}
        >
          <ChevronLeft size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">
          {numPages > 0 ? `Page ${pageNum} of ${numPages}` : "Loading..."}
        </span>
        <IconButton
          small
          label="Next page"
          disabled={pageNum >= numPages}
          onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
        >
          <ChevronRight size={15} aria-hidden="true" />
        </IconButton>
        <IconButton
          small
          label="Zoom out"
          onClick={() => setScale((s) => Math.max(0.5, Math.round((s - 0.2) * 10) / 10))}
        >
          <ZoomOut size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">{Math.round(scale * 100)}%</span>
        <IconButton
          small
          label="Zoom in"
          onClick={() => setScale((s) => Math.min(3, Math.round((s + 0.2) * 10) / 10))}
        >
          <ZoomIn size={15} aria-hidden="true" />
        </IconButton>
        <span className="viewer-meta" />
        <IconButton
          small
          label="Open in default app"
          onClick={() =>
            void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))
          }
        >
          <ExternalLink size={15} aria-hidden="true" />
        </IconButton>
      </div>
      <ScrollArea className="viewer-stage"
        onKeyDown={pageKeys((step) =>
          setPageNum((p) => Math.max(1, Math.min(numPages || 1, p + step)))
        )}
      >
        {loading ? (
          <span className="pane-faint">Loading PDF...</span>
        ) : (
          <canvas ref={canvasRef} className="viewer-pdf-canvas" />
        )}
      </ScrollArea>
    </div>
  );
}
