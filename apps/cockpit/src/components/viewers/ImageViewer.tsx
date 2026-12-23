import { useEffect, useState } from "react";
import { ExternalLink, Grid2x2, ZoomIn, ZoomOut } from "lucide-react";
import { base64ToUint8Array, formatBytes } from "../../lib/base64";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

export default function ImageViewer({ filePath }: { filePath: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [sizeBytes, setSizeBytes] = useState<number | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [checker, setChecker] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setDims(null);
    setError(null);
    setZoom("fit");

    api
      .readBinaryFile(filePath)
      .then((res) => {
        if (cancelled) return;
        const blob = new Blob([base64ToUint8Array(res.data_b64)], { type: res.mime_hint });
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setSizeBytes(res.size_bytes);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [filePath]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const zoomStep = (delta: number) => {
    setZoom((prev) => {
      const base = prev === "fit" ? 1 : prev;
      return Math.max(0.25, Math.min(4, Math.round((base + delta) * 100) / 100));
    });
  };

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <IconButton small label="Zoom out" onClick={() => zoomStep(-0.25)}>
          <ZoomOut size={15} aria-hidden="true" />
        </IconButton>
        <span className="pane-faint">
          {zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`}
        </span>
        <IconButton small label="Zoom in" onClick={() => zoomStep(0.25)}>
          <ZoomIn size={15} aria-hidden="true" />
        </IconButton>
        <Button small onClick={() => setZoom("fit")}>
          Fit
        </Button>
        <Button small onClick={() => setZoom(1)}>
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
      <div className="viewer-stage" data-checker={checker || undefined}>
        {!url ? (
          <span className="pane-faint">Loading image...</span>
        ) : (
          <img
            src={url}
            alt={basename(filePath)}
            className="viewer-image"
            data-fit={zoom === "fit" || undefined}
            style={zoom === "fit" ? undefined : { transform: `scale(${zoom})`, transformOrigin: "center" }}
            onLoad={(e) => {
              const img = e.currentTarget;
              setDims({ w: img.naturalWidth, h: img.naturalHeight });
            }}
          />
        )}
      </div>
    </div>
  );
}
