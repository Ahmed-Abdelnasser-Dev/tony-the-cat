import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

function tokenFromMediaUrl(url: string): string {
  const slash = url.lastIndexOf("/");
  return slash >= 0 ? url.slice(slash + 1) : url;
}

export default function VideoViewer({ filePath }: { filePath: string }) {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let activeToken: string | null = null;
    setMediaUrl(null);
    setError(null);

    api
      .authorizeMediaPath(filePath)
      .then((url) => {
        const token = tokenFromMediaUrl(url);
        if (cancelled) {
          void api.revokeMediaPath(token).catch(() => {});
          return;
        }
        activeToken = token;
        setMediaUrl(url);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
      if (activeToken) {
        void api.revokeMediaPath(activeToken).catch(() => {});
      }
    };
  }, [filePath]);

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
      <div className="viewer-stage">
        {!mediaUrl ? (
          <span className="pane-faint">Opening video stream...</span>
        ) : (
          <video
            controls
            src={mediaUrl}
            className="viewer-video"
            onError={() => setError("Could not decode or stream this video in the built-in player.")}
          />
        )}
      </div>
    </div>
  );
}
