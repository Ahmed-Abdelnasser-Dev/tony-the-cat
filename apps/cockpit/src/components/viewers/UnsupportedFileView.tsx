import { ExternalLink, FileWarning } from "lucide-react";
import { basename } from "../../lib/paths";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button } from "../ui";

/** The system's "not found", which the commands pass on. */
const GONE = /\(os error [23]\)/;

export function UnsupportedFileView({
  filePath,
  reason,
  sizeBytes,
}: {
  filePath: string;
  reason?: string | null;
  sizeBytes?: number | null;
}) {
  const name = basename(filePath) || filePath;
  const gone = GONE.test(reason ?? "");
  const sizeLabel =
    sizeBytes != null
      ? sizeBytes < 1024
        ? `${sizeBytes} B`
        : sizeBytes < 1024 * 1024
          ? `${(sizeBytes / 1024).toFixed(1)} KB`
          : `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : null;

  return (
    <div className="viewer-fallback">
      <div className="viewer-fallback-card">
        <FileWarning size={28} aria-hidden="true" className="viewer-fallback-icon" />
        <div className="viewer-fallback-title">{name}</div>
        <p className="viewer-fallback-text">
          {gone ? "File moved or removed" : reason || "This file cannot be previewed inside Tony."}
          {sizeLabel ? ` (${sizeLabel})` : ""}
        </p>
        {!gone && (
          <Button
            kind="main"
            small
            onClick={() =>
              void api.openPathDefault(filePath).catch((e) => tell("bad", String(e)))
            }
          >
            <ExternalLink size={14} aria-hidden="true" />
            Open in default app
          </Button>
        )}
      </div>
    </div>
  );
}
