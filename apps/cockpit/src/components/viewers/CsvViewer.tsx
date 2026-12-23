import { useMemo, useState } from "react";
import { Code, ExternalLink } from "lucide-react";
import { fileExtension } from "../../lib/fileKind";
import { tell } from "../../lib/news";
import { basename } from "../../lib/paths";
import { api } from "../../types";
import { Button, IconButton } from "../ui";
import { DataTable, MAX_COLUMNS, tableSize, WrapButton } from "./DataTable";
import { ScrollArea } from "./ScrollArea";

const MAX_ROWS = 50_000;

/** The separator of a `.csv`: the one its first line has most of, outside quotes. */
function findDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      // A doubled quote is one quote of the text, and the field goes on.
      if (ch === '"' && text[i + 1] === '"') i += 1;
      else if (ch === '"') quoted = false;
      continue;
    }
    if ((ch === "\n" || ch === "\r") && Object.values(counts).some(Boolean)) break;
    quoted = fieldStart && ch === '"';
    fieldStart = ch in counts || ch === "\n" || ch === "\r";
    if (ch in counts) counts[ch] += 1;
  }
  // The sort is stable, so a tie keeps the comma, then the semicolon.
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

/**
 * The header and the first `MAX_ROWS` rows, without the columns that are never drawn.
 * `totalRows` and `columns` count all of the file.
 */
function parseDelimited(text: string, delimiter: string) {
  const rows: string[][] = [];
  const separator = delimiter.charCodeAt(0);
  let row: string[] = [];
  let fields = 0;
  let columns = 0;
  let totalRows = 0;
  let i = 0;
  while (i < text.length || fields > 0) {
    let field = "";
    // A quote opens a quoted field only at its start; elsewhere it is text.
    if (text[i] === '"') {
      let from = i + 1;
      let end = text.indexOf('"', from);
      while (end !== -1 && text[end + 1] === '"') {
        field += text.slice(from, end + 1);
        from = end + 2;
        end = text.indexOf('"', from);
      }
      field += text.slice(from, end === -1 ? text.length : end);
      i = end === -1 ? text.length : end + 1;
    }
    let end = i;
    for (; end < text.length; end += 1) {
      const code = text.charCodeAt(end);
      if (code === separator || code === 10 || code === 13) break;
    }
    field += text.slice(i, end);
    fields += 1;
    if (fields <= MAX_COLUMNS && totalRows <= MAX_ROWS) row.push(field);
    if (end < text.length && text.charCodeAt(end) === separator) {
      i = end + 1;
      continue;
    }
    i = end + (text[end] === "\r" && text[end + 1] === "\n" ? 2 : 1);
    columns = Math.max(columns, fields);
    if (totalRows <= MAX_ROWS) rows.push(row);
    totalRows += 1;
    row = [];
    fields = 0;
  }
  return { header: rows[0] ?? [], body: rows.slice(1), totalRows: Math.max(0, totalRows - 1), columns };
}

export default function CsvViewer({
  content,
  filePath,
  onEdit,
}: {
  content: string;
  filePath: string;
  onEdit: () => void;
}) {
  const isTsv = fileExtension(filePath) === "tsv";
  const [wrap, setWrap] = useState(false);
  const table = useMemo(() => {
    const text = content.startsWith("\uFEFF") ? content.slice(1) : content;
    const delimiter = isTsv ? "\t" : findDelimiter(text);
    // Where commas separate, they are not also decimals.
    return { ...parseDelimited(text, delimiter), decimalComma: delimiter !== "," };
  }, [content, isTsv]);

  return (
    <div className="viewer-shell">
      <div className="viewer-bar">
        <Button small onClick={onEdit}>
          <Code size={14} aria-hidden="true" />
          Edit raw
        </Button>
        <span className="pane-faint viewer-meta">
          {tableSize(table.body.length, table.totalRows, table.columns)}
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
      {table.columns === 0 ? (
        <ScrollArea className="viewer-table-wrap">
          <p className="pane-empty">This file is empty.</p>
        </ScrollArea>
      ) : (
        <DataTable
          label={basename(filePath)}
          header={table.header}
          rows={table.body}
          columns={table.columns}
          wrap={wrap}
          decimalComma={table.decimalComma}
        />
      )}
    </div>
  );
}
