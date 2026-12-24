import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { recallPosition, rememberPosition } from "../../lib/mediaPositions";
import { api } from "../../types";

/** How long a changed file must stay as it is before it is opened again. */
const QUIET_MS = 1000;

/**
 * Streams an audio or video file to a media element. It goes on where the file was, and tells the
 * memory manager while it plays, so the Pane is not put to sleep.
 */
export function useMediaStream(
  paneId: string,
  filePath: string,
  playError: string,
  version: number,
  onRead?: (version: number) => void,
) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const playing = useRef(false);
  // A new version is opened only while nothing plays, which it would stop, and only once the
  // file is left alone: a file still being written would be opened over and over.
  const [shown, setShown] = useState(version);
  const latest = useRef(version);
  latest.current = version;
  useEffect(() => {
    // Heard. Opening it waits, and must not hold back the next report.
    onRead?.(version);
    const timer = setTimeout(() => {
      if (!playing.current) setShown(version);
    }, QUIET_MS);
    return () => clearTimeout(timer);
  }, [version]);
  /** What changed while it played, such as the file going away, shows once it stops. */
  const stopped = () => {
    report(false);
    setShown(latest.current);
  };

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
    onPause: stopped,
    onEnded: stopped,
    onError: () => {
      stopped();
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
