import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { recallPosition, rememberPosition } from "../../lib/mediaPositions";
import { api } from "../../types";

/**
 * Streams an audio or video file to a media element. It goes on where the file was, and tells the
 * memory manager while it plays, so the Pane is not put to sleep.
 */
export function useMediaStream(paneId: string, filePath: string, playError: string, version: number) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const playing = useRef(false);
  // A new version is opened only while nothing plays: it would stop the sound.
  const [shown, setShown] = useState(version);
  useEffect(() => {
    if (!playing.current) setShown(version);
  }, [version]);

  const report = (now: boolean) => {
    if (playing.current === now) return;
    playing.current = now;
    void api.reportMediaPlaying(paneId, now).catch(() => {});
  };

  useEffect(() => {
    let cancelled = false;
    let activeUrl: string | null = null;
    setUrl(null);
    setError(null);

    api
      .authorizeMediaPath(filePath)
      .then((opened) => {
        if (cancelled) {
          void api.revokeMediaPath(opened).catch(() => {});
          return;
        }
        activeUrl = opened;
        setUrl(opened);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
      // A removed media element does not say that it stopped.
      report(false);
      if (activeUrl) void api.revokeMediaPath(activeUrl).catch(() => {});
    };
  }, [paneId, filePath, shown]);

  type Media = SyntheticEvent<HTMLMediaElement>;
  const events = {
    onPlay: () => report(true),
    onPause: () => report(false),
    onEnded: () => report(false),
    onError: () => {
      report(false);
      setError(playError);
    },
    onLoadedMetadata: (e: Media) => {
      const at = recallPosition(filePath);
      if (at) e.currentTarget.currentTime = at;
    },
    onTimeUpdate: (e: Media) => {
      const media = e.currentTarget;
      rememberPosition(filePath, media.ended ? 0 : media.currentTime);
    },
  };

  return { url, error, events };
}
