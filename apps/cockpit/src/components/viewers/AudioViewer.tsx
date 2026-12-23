import { useRef, useState } from "react";
import { ExternalLink, Music, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { useViewerFocus } from "./ScrollArea";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { useMediaStream } from "./useMediaStream";

function clock(seconds: number): string {
  if (!Number.isFinite(seconds)) return "--:--";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(total % 60)}`;
}

export default function AudioViewer({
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
  const { url, error, events } = useMediaStream(paneId, filePath, "Could not play this audio file.", version, onRead);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playRef = useRef<HTMLButtonElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(NaN);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  useViewerFocus(playRef);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    // A file that does not play also raises `error`.
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  };
  const seek = (seconds: number) => {
    if (audioRef.current) audioRef.current.currentTime = seconds;
    setTime(seconds);
  };
  const sound = (nextVolume: number, nextMuted: boolean) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = nextVolume;
    audio.muted = nextMuted;
    setVolume(nextVolume);
    setMuted(nextMuted);
  };
  const name = basename(filePath);

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <span className="viewer-meta" />
        <Button
          small
          onClick={() => void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))}
        >
          <ExternalLink size={14} aria-hidden="true" />
          Open in default app
        </Button>
      </div>
      <div className="viewer-stage">
        <div className="viewer-audio">
          <Music size={28} aria-hidden="true" className="viewer-fallback-icon" />
          <div className="viewer-fallback-title">{name}</div>
          <input
            type="range"
            className="viewer-range"
            aria-label="Seek"
            aria-valuetext={clock(time)}
            min={0}
            max={Number.isFinite(duration) ? duration : 0}
            step={1}
            value={time}
            disabled={!Number.isFinite(duration)}
            onChange={(e) => seek(Number(e.target.value))}
          />
          <div className="viewer-audio-controls">
            <IconButton ref={playRef} label={playing ? "Pause" : "Play"} onClick={toggle}>
              {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}
            </IconButton>
            <span className="pane-faint viewer-audio-time">
              {clock(time)} / {clock(duration)}
            </span>
            <IconButton
              small
              label={muted ? "Unmute" : "Mute"}
              onClick={() => sound(volume, !muted)}
            >
              {muted ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
            </IconButton>
            <input
              type="range"
              className="viewer-range viewer-volume"
              aria-label="Volume"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => sound(Number(e.target.value), false)}
            />
          </div>
          {url && (
            <audio
              ref={audioRef}
              src={url}
              preload="metadata"
              {...events}
              onPlay={() => {
                setPlaying(true);
                events.onPlay();
              }}
              onPause={() => {
                setPlaying(false);
                events.onPause();
              }}
              onEnded={() => {
                setPlaying(false);
                events.onEnded();
              }}
              onLoadedMetadata={(e) => {
                setDuration(e.currentTarget.duration);
                events.onLoadedMetadata(e);
                setTime(e.currentTarget.currentTime);
              }}
              onDurationChange={(e) => setDuration(e.currentTarget.duration)}
              onTimeUpdate={(e) => {
                setTime(e.currentTarget.currentTime);
                events.onTimeUpdate(e);
              }}
              onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
            />
          )}
        </div>
      </div>
    </div>
  );
}
