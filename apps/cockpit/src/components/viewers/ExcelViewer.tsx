import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { tell } from "../../lib/news";
import { api, type SpreadsheetData } from "../../types";
import { IconButton } from "../ui";
import { DataTable, tableSize } from "./DataTable";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { ScrollArea } from "./ScrollArea";

/** The header and 2,000 rows. */
const MAX_SHEET_ROWS = 2001;

export default function ExcelViewer({ filePath }: { filePath: string }) {
  return <Workbook key={filePath} filePath={filePath} />;
}

function Workbook({ filePath }: { filePath: string }) {
  // The sheet of the last answer stays while the chosen one loads, for its tabs.
  const [data, setData] = useState<SpreadsheetData | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .readSpreadsheet(filePath, chosen, MAX_SHEET_ROWS)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, chosen]);

  const sheet = data && (chosen === null || data.sheet === chosen) ? data : null;
  const body = useMemo(() => sheet?.rows.slice(1) ?? [], [sheet]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const active = chosen ?? data?.sheet;
  const message = !sheet
    ? "Loading sheet..."
    : sheet.error ?? (sheet.rows.length === 0 ? "This sheet is empty." : null);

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
                onClick={() => setChosen(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <span className="pane-faint viewer-meta">
          {sheet && !sheet.error
            ? tableSize(body.length, Math.max(0, sheet.total_rows - 1), sheet.total_columns)
            : ""}
        </span>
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
        <DataTable key={sheet.sheet} header={sheet.rows[0]} rows={body} columns={sheet.total_columns} />
      )}
    </div>
  );
}
