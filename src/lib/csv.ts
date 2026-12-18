// Small RFC 4180 CSV reader and writer. Handles quoted fields, escaped quotes,
// embedded newlines, CRLF, a byte-order mark, and comma, semicolon or tab
// delimiters (Excel in many European locales saves with semicolons).

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

export function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = [",", ";", "\t"].map((d) => {
    let n = 0;
    let inQuotes = false;
    for (const ch of firstLine) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (ch === d && !inQuotes) n++;
    }
    return [d, n] as const;
  });
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

export function parseCsv(input: string, delimiter?: string): ParsedCsv {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const d = delimiter ?? detectDelimiter(text);
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;
  let i = 0;

  const endField = () => {
    record.push(field);
    field = "";
  };
  const endRecord = () => {
    endField();
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
      } else {
        field += ch;
      }
      i++;
      continue;
    }
    if (ch === '"' && field === "") inQuotes = true;
    else if (ch === d) endField();
    else if (ch === "\n") endRecord();
    else if (ch === "\r") {
      if (text[i + 1] !== "\n") endRecord();
    } else field += ch;
    i++;
  }
  if (field !== "" || record.length > 0) endRecord();

  const [headerRow = [], ...rows] = records;
  const headers = headerRow.map((h) => h.trim());
  // Pad short rows so every row has a value per header.
  const width = headers.length;
  return { headers, rows: rows.map((r) => (r.length < width ? [...r, ...Array(width - r.length).fill("")] : r)), delimiter: d };
}

function escapeCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(escapeCell).join(",")).join("\r\n") + "\r\n";
}
