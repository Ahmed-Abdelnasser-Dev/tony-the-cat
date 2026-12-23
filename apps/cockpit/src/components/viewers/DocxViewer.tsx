import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import mammoth from "mammoth";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { IconButton } from "../ui";
import { SafeDocument } from "./SafeDocument";
import { ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";

export default function DocxViewer({
  filePath,
  version = 0,
  onOpenFile,
}: {
  filePath: string;
  version?: number;
  onOpenFile?: (path: string) => void;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .readBinaryFile(filePath)
      .then(async (bytes) => {
        if (cancelled) return;
        const result = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
        if (cancelled) return;
        setHtml(result.value);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, version]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <span className="pane-faint viewer-meta">Word document preview</span>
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
      <ScrollArea className="viewer-doc-wrap">
        {html === null ? (
          <p className="pane-empty">Loading document...</p>
        ) : (
          <SafeDocument html={html} filePath={filePath} onOpenFile={onOpenFile} />
        )}
      </ScrollArea>
    </div>
  );
}
