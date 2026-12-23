import { useEffect, useState } from "react";
import { Code, ExternalLink, Grid2x2 } from "lucide-react";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

export default function SvgViewer({
  filePath,
  onEdit,
}: {
  filePath: string;
  onEdit: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [checker, setChecker] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);

    api
      .readTextFile(filePath)
      .then((file) => {
        if (cancelled) return;
        // Render SVG strictly inside an <img> blob URL so embedded scripts never run.
        const blob = new Blob([file.content], { type: "image/svg+xml" });
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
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

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <Button small onClick={onEdit}>
          <Code size={14} aria-hidden="true" />
          Edit code
        </Button>
        <IconButton
          small
          label="Toggle checkerboard background"
          pressed={checker}
          onClick={() => setChecker((v) => !v)}
        >
          <Grid2x2 size={15} aria-hidden="true" />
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
      <div className="viewer-stage" data-checker={checker || undefined}>
        {!url ? (
          <span className="pane-faint">Loading SVG...</span>
        ) : (
          <img src={url} alt={basename(filePath)} className="viewer-image" data-fit="true" />
        )}
      </div>
    </div>
  );
}
