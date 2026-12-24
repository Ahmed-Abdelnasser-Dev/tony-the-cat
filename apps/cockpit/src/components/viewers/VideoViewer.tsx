import { ExternalLink } from "lucide-react";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button } from "../ui";
import { ScrollArea } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { useMediaStream } from "./useMediaStream";

export default function VideoViewer({
  paneId,
  filePath,
  version = 0,
  onRead,
}: {
  paneId: string;
  filePath: string;
  version?: number;
  /** Told that this version was heard of. */
  onRead?: (version: number) => void;
}) {
  const { url, error, events } = useMediaStream(
    paneId,
    filePath,
    "Could not decode or stream this video in the built-in player.",
    version,
    onRead
  );

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <span className="viewer-meta" />
        <Button
          small
          onClick={() =>
            void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))
          }
        >
          <ExternalLink size={14} aria-hidden="true" />
          Open in default app
        </Button>
      </div>
      <ScrollArea className="viewer-stage">
        {!url ? (
          <span className="pane-faint">Opening video stream...</span>
        ) : (
          <video controls src={url} className="viewer-video" {...events} />
        )}
      </ScrollArea>
    </div>
  );
}
