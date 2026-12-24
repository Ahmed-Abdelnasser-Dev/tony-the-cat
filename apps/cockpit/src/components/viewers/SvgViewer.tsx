import { useEffect, useState } from "react";
import { Code, ExternalLink, Grid2x2 } from "lucide-react";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { ScrollArea } from "./ScrollArea";

export default function SvgViewer({
  content,
  filePath,
  onEdit,
}: {
  content: string;
  filePath: string;
  onEdit: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [checker, setChecker] = useState(true);

  useEffect(() => {
    // Render SVG strictly inside an <img> blob URL so embedded scripts never run.
    const objectUrl = URL.createObjectURL(new Blob([content], { type: "image/svg+xml" }));
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [content]);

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
      <ScrollArea className="viewer-stage" data-checker={checker || undefined}>
        {!url ? (
          <span className="pane-faint">Loading SVG...</span>
        ) : (
          <img src={url} alt={basename(filePath)} className="viewer-image" data-fit="true" />
        )}
      </ScrollArea>
    </div>
  );
}
