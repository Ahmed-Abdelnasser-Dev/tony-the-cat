import { useMemo, useRef, useState } from "react";
import { Code, ExternalLink, Image } from "lucide-react";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { SafeDocument } from "./SafeDocument";
import { markdownHtml } from "./markdownHtml";
import { ScrollArea } from "./ScrollArea";
import { useDocumentImages } from "./useDocumentImages";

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
  const html = useMemo(() => markdownHtml(content), [content]);
  const docRef = useRef<HTMLElement>(null);
  /** The file whose web images were asked for: the next file has to be asked again. */
  const [webFor, setWebFor] = useState<string | null>(null);
  const web = webFor === filePath;
  const hasWeb = useDocumentImages(docRef, html, filePath, web);

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <Button small onClick={onEdit}>
          <Code size={14} aria-hidden="true" />
          Edit markdown
        </Button>
        {hasWeb && !web && (
          <Button small onClick={() => setWebFor(filePath)}>
            <Image size={14} aria-hidden="true" />
            Load web images
          </Button>
        )}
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
        <SafeDocument ref={docRef} html={html} filePath={filePath} onOpenFile={onOpenFile} />
      </ScrollArea>
    </div>
  );
}
