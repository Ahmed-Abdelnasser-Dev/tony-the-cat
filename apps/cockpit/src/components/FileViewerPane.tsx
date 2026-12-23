import { lazy, Suspense, useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { classifyFile } from "../lib/fileKind";
import { TextEditorView, type TextEditorViewProps } from "./PaneViews";
import { Button } from "./ui";
import { ViewerFocus } from "./viewers/ScrollArea";
import { UnsupportedFileView } from "./viewers/UnsupportedFileView";

const ImageViewer = lazy(() => import("./viewers/ImageViewer"));
const SvgViewer = lazy(() => import("./viewers/SvgViewer"));
const VideoViewer = lazy(() => import("./viewers/VideoViewer"));
const AudioViewer = lazy(() => import("./viewers/AudioViewer"));
const CsvViewer = lazy(() => import("./viewers/CsvViewer"));
const MarkdownViewer = lazy(() => import("./viewers/MarkdownViewer"));
const PdfViewer = lazy(() => import("./viewers/PdfViewer"));
const DocxViewer = lazy(() => import("./viewers/DocxViewer"));
const ExcelViewer = lazy(() => import("./viewers/ExcelViewer"));
const PptxViewer = lazy(() => import("./viewers/PptxViewer"));

type Props = TextEditorViewProps & { paneId: string; onOpenFile?: (path: string) => void };

export function FileViewerPane(props: Props) {
  const { focused, focusRequestSeq = 0 } = props;
  return (
    <ViewerFocus.Provider value={focused ? focusRequestSeq : 0}>
      <FileView {...props} />
    </ViewerFocus.Provider>
  );
}

function FileView({ paneId, onOpenFile, ...props }: Props) {
  const { filePath } = props;
  const kind = classifyFile(filePath);
  const [editMode, setEditMode] = useState(false);

  useEffect(() => {
    setEditMode(false);
  }, [filePath]);

  // These are text: one editor holds it while going between the preview and the code, so unsaved
  // changes show in both and closing asks about them.
  if (!filePath || kind === "text" || kind === "svg" || kind === "csv" || kind === "markdown") {
    const file = { filePath: filePath ?? "", onEdit: () => setEditMode(true) };
    const preview = {
      svg: (text: string) => <SvgViewer content={text} {...file} />,
      csv: (text: string) => <CsvViewer content={text} {...file} />,
      markdown: (text: string) => <MarkdownViewer content={text} onOpenFile={onOpenFile} {...file} />,
    }[kind as string];
    return (
      <TextEditorView
        {...props}
        preview={editMode ? undefined : preview}
        headerExtra={
          preview &&
          editMode && (
            <Button small onClick={() => setEditMode(false)}>
              <Eye size={14} aria-hidden="true" />
              Preview
            </Button>
          )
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
      {kind === "video" && <VideoViewer paneId={paneId} filePath={filePath} />}
      {kind === "audio" && <AudioViewer key={filePath} paneId={paneId} filePath={filePath} />}
      {kind === "pdf" && <PdfViewer key={filePath} filePath={filePath} />}
      {kind === "docx" && <DocxViewer filePath={filePath} onOpenFile={onOpenFile} />}
      {kind === "excel" && <ExcelViewer filePath={filePath} />}
      {kind === "pptx" && <PptxViewer filePath={filePath} />}
    </Suspense>
  );
}
