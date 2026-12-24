import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { isGone, readingAgain } from "../../lib/fileWatch";
import { tell } from "../../lib/news";
import { api, type SpreadsheetData } from "../../types";
import { IconButton } from "../ui";
import { DataTable, tableSize, WrapButton } from "./DataTable";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { ScrollArea } from "./ScrollArea";

/** The header and 2,000 rows. */
const MAX_SHEET_ROWS = 2001;

interface Props {
  filePath: string;
  version?: number;
  /** Told once this version is shown, or cannot be. */
  onRead?: (version: number) => void;
}

export default function ExcelViewer({ filePath, version = 0, onRead }: Props) {
  return <Workbook key={filePath} filePath={filePath} version={version} onRead={onRead} />;
}

function Workbook({ filePath, version, onRead }: Props & { version: number }) {
  // The sheet of the last answer stays while the chosen one loads, for its tabs.
  const [data, setData] = useState<SpreadsheetData | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ sheet: string | null; reason: string } | null>(null);
  const [wrap, setWrap] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // A file that is gone stays said to be gone until a read succeeds.
    setFailed((last) => (last && isGone(last.reason) ? last : null));
    readingAgain(version > 0, () => api.readSpreadsheet(filePath, chosen, MAX_SHEET_ROWS))
      .then((res) => {
        if (cancelled) return;
        // The chosen sheet is gone from the file: the first one is shown, which reads again.
        if (chosen !== null && !res.sheets.includes(chosen)) setChosen(null);
        else {
          setFailed(null);
          setData(res);
          onRead?.(version);
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setFailed({ sheet: chosen, reason: String(e) });
        onRead?.(version);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, version, chosen, retry]);

  const sheet = data && (chosen === null || data.sheet === chosen) ? data : null;
  const body = useMemo(() => sheet?.rows.slice(1) ?? [], [sheet]);

  // Nothing was read yet, or the file has gone since: the file itself cannot be shown.
  if (failed && (!data || isGone(failed.reason))) {
    return <UnsupportedFileView filePath={filePath} reason={failed.reason} />;
  }

  const active = chosen ?? data?.sheet;
  const failure = failed && failed.sheet === chosen ? failed.reason : null;
  const message =
    failure ??
    (!sheet
      ? "Loading sheet..."
      : sheet.error ?? (sheet.rows.length === 0 ? "This sheet is empty." : null));

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        {data && data.sheets.length > 0 && (
          <div className="viewer-tabs" role="tablist" aria-label="Sheets">
            {data.sheets.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={name === active}
                data-active={name === active || undefined}
                className="viewer-tab"
                onClick={() => {
                  setChosen(name);
                  if (failed?.sheet === name) setRetry(retry + 1);
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <span className="pane-faint viewer-meta">
          {sheet && !sheet.error && !failure
            ? tableSize(body.length, Math.max(0, sheet.total_rows - 1), sheet.total_columns) +
              (sheet.text_cut ? ", some long text is cut" : "")
            : ""}
        </span>
        <WrapButton on={wrap} onToggle={() => setWrap(!wrap)} />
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
      {!sheet || message ? (
        <ScrollArea className="viewer-table-wrap">
          <p className="pane-empty">{message}</p>
        </ScrollArea>
      ) : (
        <DataTable
          key={sheet.sheet}
          label={sheet.sheet}
          header={sheet.rows[0]}
          rows={body}
          columns={sheet.total_columns}
          wrap={wrap}
        />
      )}
    </div>
  );
}
