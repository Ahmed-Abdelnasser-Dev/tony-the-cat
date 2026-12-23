import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { tell } from "../../lib/news";
import { api, type SpreadsheetData } from "../../types";
import { IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";
import { ScrollArea } from "./ScrollArea";

export default function ExcelViewer({ filePath, version = 0 }: { filePath: string; version?: number }) {
  const [data, setData] = useState<SpreadsheetData | null>(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    api
      .readSpreadsheet(filePath)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setActiveSheet((i) => Math.max(0, Math.min(i, res.sheets.length - 1)));
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, version]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const sheet = data?.sheets[activeSheet] ?? null;

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        {data && data.sheets.length > 0 && (
          <div className="viewer-tabs" role="tablist" aria-label="Sheets">
            {data.sheets.map((s, idx) => (
              <button
                key={s.name}
                type="button"
                role="tab"
                aria-selected={idx === activeSheet}
                data-active={idx === activeSheet || undefined}
                className="viewer-tab"
                onClick={() => setActiveSheet(idx)}
              >
                {s.name}
              </button>
            ))}
          </div>
        )}
        <span className="pane-faint viewer-meta">
          {sheet
            ? sheet.truncated
              ? `Showing first ${sheet.rows.length.toLocaleString()} of ${sheet.total_rows.toLocaleString()} rows`
              : `${sheet.total_rows.toLocaleString()} rows`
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
      <ScrollArea className="viewer-table-wrap">
        {!data ? (
          <p className="pane-empty">Loading workbook...</p>
        ) : !sheet || sheet.rows.length === 0 ? (
          <p className="pane-empty">This sheet is empty.</p>
        ) : (
          <table className="viewer-table">
            <thead>
              <tr>
                {sheet.rows[0].map((cell, ci) => (
                  <th key={ci}>{cell}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.slice(1).map((row, ri) => (
                <tr key={ri}>
                  {sheet.rows[0].map((_, ci) => (
                    <td key={ci}>{row[ci] ?? ""}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </ScrollArea>
    </div>
  );
}
