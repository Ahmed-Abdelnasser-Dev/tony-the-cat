import { lazy, Suspense, useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { classifyFile } from "../lib/fileKind";
import { TextEditorView, type TextEditorViewProps } from "./PaneViews";
import { Button } from "./ui";
import { UnsupportedFileView } from "./viewers/UnsupportedFileView";

const ImageViewer = lazy(() => import("./viewers/ImageViewer"));
const SvgViewer = lazy(() => import("./viewers/SvgViewer"));
const VideoViewer = lazy(() => import("./viewers/VideoViewer"));
const CsvViewer = lazy(() => import("./viewers/CsvViewer"));
const MarkdownViewer = lazy(() => import("./viewers/MarkdownViewer"));
const PdfViewer = lazy(() => import("./viewers/PdfViewer"));
const DocxViewer = lazy(() => import("./viewers/DocxViewer"));
const ExcelViewer = lazy(() => import("./viewers/ExcelViewer"));
const PptxViewer = lazy(() => import("./viewers/PptxViewer"));

export function FileViewerPane(props: TextEditorViewProps) {
  const { filePath } = props;
  const kind = classifyFile(filePath);
  const [editMode, setEditMode] = useState(false);

  useEffect(() => {
    setEditMode(false);
  }, [filePath]);

  if (!filePath || kind === "text") {
    return <TextEditorView {...props} />;
  }

  if (editMode && (kind === "svg" || kind === "csv" || kind === "markdown")) {
    return (
      <TextEditorView
        {...props}
        headerExtra={
          <Button small onClick={() => setEditMode(false)}>
            <Eye size={14} aria-hidden="true" />
            Preview
          </Button>
        }
      />
    );
  }

  if (kind === "binary") {
    return <UnsupportedFileView filePath={filePath} />;
  }

  return (
    <Suspense fallback={<div className="pane-empty">Loading preview...</div>}>
      {kind === "image" && <ImageViewer filePath={filePath} />}
      {kind === "svg" && <SvgViewer filePath={filePath} onEdit={() => setEditMode(true)} />}
      {kind === "video" && <VideoViewer filePath={filePath} />}
      {kind === "csv" && <CsvViewer filePath={filePath} onEdit={() => setEditMode(true)} />}
      {kind === "markdown" && (
        <MarkdownViewer filePath={filePath} onEdit={() => setEditMode(true)} />
      )}
      {kind === "pdf" && <PdfViewer filePath={filePath} />}
      {kind === "docx" && <DocxViewer filePath={filePath} />}
      {kind === "excel" && <ExcelViewer filePath={filePath} />}
      {kind === "pptx" && <PptxViewer filePath={filePath} />}
    </Suspense>
  );
}
