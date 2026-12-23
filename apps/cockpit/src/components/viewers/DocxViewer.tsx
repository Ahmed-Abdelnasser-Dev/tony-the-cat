import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import mammoth from "mammoth";
import { base64ToUint8Array } from "../../lib/base64";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { IconButton } from "../ui";
import { SafeDocument } from "./SafeDocument";
import { UnsupportedFileView } from "./UnsupportedFileView";

export default function DocxViewer({
  filePath,
  onOpenFile,
}: {
  filePath: string;
  onOpenFile?: (path: string) => void;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setHtml(null);
    setError(null);

    api
      .readBinaryFile(filePath)
      .then(async (res) => {
        if (cancelled) return;
        const bytes = base64ToUint8Array(res.data_b64);
        const result = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
        if (cancelled) return;
        setHtml(result.value);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath]);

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
      <div className="viewer-doc-wrap">
        {html === null ? (
          <p className="pane-empty">Loading document...</p>
        ) : (
          <SafeDocument html={html} filePath={filePath} onOpenFile={onOpenFile} />
        )}
      </div>
    </div>
  );
}
