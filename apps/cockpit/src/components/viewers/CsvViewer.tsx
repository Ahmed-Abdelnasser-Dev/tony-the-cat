import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Code, ExternalLink } from "lucide-react";
import { fileExtension } from "../../lib/fileKind";
import { tell } from "../../lib/news";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { UnsupportedFileView } from "./UnsupportedFileView";

const MAX_PREVIEW_ROWS = 2000;

function parseDelimited(text: string, delimiter: string): { rows: string[][]; totalRows: number; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let totalRows = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      totalRows += 1;
      if (rows.length <= MAX_PREVIEW_ROWS) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    totalRows += 1;
    if (rows.length <= MAX_PREVIEW_ROWS) rows.push(row);
  }
  return { rows, totalRows, truncated: totalRows > MAX_PREVIEW_ROWS + 1 };
}

export default function CsvViewer({
  filePath,
  onEdit,
}: {
  filePath: string;
  onEdit: () => void;
}) {
  const [raw, setRaw] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  useEffect(() => {
    let cancelled = false;
    setRaw(null);
    setError(null);
    setSortCol(null);

    api
      .readTextFile(filePath)
      .then((file) => {
        if (!cancelled) setRaw(file.content);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });

    return () => {
      cancelled = true;
    };
  }, [filePath]);

  const delimiter = fileExtension(filePath) === "tsv" ? "\t" : ",";
  const parsed = useMemo(() => (raw !== null ? parseDelimited(raw, delimiter) : null), [raw, delimiter]);

  const headers = parsed?.rows[0] ?? [];
  const bodyRows = useMemo(() => {
    const data = parsed?.rows.slice(1) ?? [];
    if (sortCol === null) return data;
    return [...data].sort((a, b) => {
      const av = a[sortCol] ?? "";
      const bv = b[sortCol] ?? "";
      const an = Number(av);
      const bn = Number(bv);
      const cmp =
        av !== "" && bv !== "" && !Number.isNaN(an) && !Number.isNaN(bn)
          ? an - bn
          : av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [parsed, sortCol, sortDir]);

  if (error) {
    return <UnsupportedFileView filePath={filePath} reason={error} />;
  }

  const toggleSort = (idx: number) => {
    if (sortCol === idx) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(idx);
      setSortDir("asc");
    }
  };

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <Button small onClick={onEdit}>
          <Code size={14} aria-hidden="true" />
          Edit raw
        </Button>
        {parsed && (
          <span className="pane-faint viewer-meta">
            {parsed.truncated
              ? `Showing first ${MAX_PREVIEW_ROWS.toLocaleString()} of ${(parsed.totalRows - 1).toLocaleString()} rows`
              : `${Math.max(0, parsed.totalRows - 1).toLocaleString()} rows`}
          </span>
        )}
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
      <div className="viewer-table-wrap">
        {!parsed ? (
          <p className="pane-empty">Loading table...</p>
        ) : headers.length === 0 ? (
          <p className="pane-empty">This file is empty.</p>
        ) : (
          <table className="viewer-table">
            <thead>
              <tr>
                {headers.map((h, i) => (
                  <th key={i}>
                    <button
                      type="button"
                      className="viewer-th-btn"
                      onClick={() => toggleSort(i)}
                    >
                      <span>{h || `Col ${i + 1}`}</span>
                      {sortCol === i &&
                        (sortDir === "asc" ? (
                          <ArrowUp size={12} aria-hidden="true" />
                        ) : (
                          <ArrowDown size={12} aria-hidden="true" />
                        ))}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{r[ci] ?? ""}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
