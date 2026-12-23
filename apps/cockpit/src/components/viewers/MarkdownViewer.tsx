import { useEffect, useMemo, useState } from "react";
import { Code, ExternalLink } from "lucide-react";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

export default function MarkdownViewer({
  filePath,
  onEdit,
}: {
  filePath: string;
  onEdit: () => void;
}) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setError(null);

    api
      .readTextFile(filePath)
      .then((file) => {
        if (!cancelled) setContent(file.content);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const sanitizedHtml = useMemo(() => {
    if (content === null) return "";
    const rawHtml = marked.parse(content, { async: false });
    return DOMPurify.sanitize(typeof rawHtml === "string" ? rawHtml : "");
  }, [content]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <Button small onClick={onEdit}>
          <Code size={14} aria-hidden="true" />
          Edit markdown
        </Button>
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
      <div className="viewer-doc-wrap">
        {content === null ? (
          <p className="pane-empty">Loading markdown...</p>
        ) : (
          <article
            className="viewer-prose"
            dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
          />
        )}
      </div>
    </div>
  );
}
