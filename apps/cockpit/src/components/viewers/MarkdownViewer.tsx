import { useMemo } from "react";
import { Code, ExternalLink } from "lucide-react";
import { marked } from "marked";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { SafeDocument } from "./SafeDocument";
import { ScrollArea } from "./ScrollArea";

export default function MarkdownViewer({
  content,
  filePath,
  onEdit,
  onOpenFile,
}: {
  content: string;
  filePath: string;
  onEdit: () => void;
  onOpenFile?: (path: string) => void;
}) {
  const html = useMemo(() => marked.parse(content, { async: false }), [content]);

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
      <ScrollArea className="viewer-doc-wrap">
        <SafeDocument html={html} filePath={filePath} onOpenFile={onOpenFile} />
      </ScrollArea>
    </div>
  );
}
