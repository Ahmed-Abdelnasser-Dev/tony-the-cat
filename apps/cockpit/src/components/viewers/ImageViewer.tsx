import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ExternalLink, Grid2x2, ZoomIn, ZoomOut } from "lucide-react";
import { imageMime } from "../../lib/fileKind";
import { readingAgain } from "../../lib/fileWatch";
import { formatBytes } from "../../lib/formatBytes";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;

type Anchor = { x: number; y: number; fx: number; fy: number };

export default function ImageViewer({
  filePath,
  version = 0,
  onRead,
}: {
  filePath: string;
  version?: number;
  /** Told once this version is shown, or cannot be. */
  onRead?: (version: number) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [checker, setChecker] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pannable, setPannable] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  /** The point of the image that must stay under the pointer while it is zoomed. */
  const anchorRef = useRef<Anchor | null>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    readingAgain(version > 0, () => api.readBinaryFile(filePath))
      .then((bytes) => {
        if (cancelled) return;
        setUrl(URL.createObjectURL(new Blob([bytes], { type: imageMime(filePath) })));
        setSizeBytes(bytes.length);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) onRead?.(version);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, version]);

  // The picture shown stays until the next one is read.
  useEffect(() => {
    if (url) return () => URL.revokeObjectURL(url);
  }, [url]);

  /** Zooms from the size shown now, which "fit" only knows from the image itself. */
  const zoomBy = (factor: number, anchor?: Anchor) => {
    const img = imgRef.current;
    setZoom((prev) => {
      const fitted = img && dims ? Math.min(img.clientWidth / dims.w, img.clientHeight / dims.h) : 0;
      const shown = prev === "fit" ? fitted || 1 : prev;
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, shown * factor));
      // At a limit nothing moves, and a kept point would move the next zoom instead.
      if (anchor && next !== prev) anchorRef.current = anchor;
      return next;
    });
  };
  const zoomByRef = useRef(zoomBy);
  zoomByRef.current = zoomBy;

  // Not `onWheel`: React's listener is passive, and the pane must not scroll as well.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      const img = imgRef.current;
      if (!e.ctrlKey || !img) return;
      e.preventDefault();
      const box = img.getBoundingClientRect();
      const anchor = {
        x: e.clientX,
        y: e.clientY,
        fx: (e.clientX - box.left) / box.width,
        fy: (e.clientY - box.top) / box.height,
      };
      const notch = Math.max(-100, Math.min(100, e.deltaY));
      zoomByRef.current(ZOOM_STEP ** (-notch / 100), anchor);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [error]);

  const measurePan = () => {
    const stage = stageRef.current;
    if (!stage) return;
    setPannable(stage.scrollWidth > stage.clientWidth || stage.scrollHeight > stage.clientHeight);
  };

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (stage && anchor && imgRef.current) {
      const box = imgRef.current.getBoundingClientRect();
      stage.scrollLeft += box.left + anchor.fx * box.width - anchor.x;
      stage.scrollTop += box.top + anchor.fy * box.height - anchor.y;
    }
    measurePan();
  }, [zoom, dims]);

  const startDrag = (e: ReactPointerEvent<HTMLImageElement>) => {
    const stage = stageRef.current;
    if (!stage || e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, left: stage.scrollLeft, top: stage.scrollTop };
  };
  const drag = (e: ReactPointerEvent) => {
    const from = dragRef.current;
    if (!from || !stageRef.current) return;
    stageRef.current.scrollLeft = from.left - (e.clientX - from.x);
    stageRef.current.scrollTop = from.top - (e.clientY - from.y);
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <IconButton small label="Zoom out" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomOut size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">
          {zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`}
        </span>
        <IconButton small label="Zoom in" onClick={() => zoomBy(ZOOM_STEP)}>
          <ZoomIn size={15} aria-hidden="true" />
        </IconButton>
        <Button small aria-pressed={zoom === "fit"} onClick={() => setZoom("fit")}>
          Fit
        </Button>
        <Button small aria-pressed={zoom === 1} onClick={() => setZoom(1)}>
          100%
        </Button>
        <IconButton
          small
          label="Toggle checkerboard background"
          pressed={checker}
          onClick={() => setChecker((v) => !v)}
        >
          <Grid2x2 size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint viewer-meta">
          {dims ? `${dims.w} × ${dims.h}` : ""}
          {dims && sizeBytes !== null ? " · " : ""}
          {sizeBytes !== null ? formatBytes(sizeBytes) : ""}
        </span>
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
      <ScrollArea
        ref={stageRef}
        className="viewer-stage"
        data-checker={checker || undefined}
        onPointerEnter={measurePan}
      >
        {!url ? (
          <span className="pane-faint">Loading image...</span>
        ) : (
          <img
            ref={imgRef}
            src={url}
            alt={basename(filePath)}
            className="viewer-image"
            data-fit={zoom === "fit" || undefined}
            data-pan={pannable || undefined}
            draggable={false}
            style={zoom === "fit" || !dims ? undefined : { width: dims.w * zoom, maxWidth: "none" }}
            onPointerDown={startDrag}
            onPointerMove={drag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDims({ w: img.naturalWidth, h: img.naturalHeight });
            }}
          />
        )}
      </ScrollArea>
    </div>
  );
}
