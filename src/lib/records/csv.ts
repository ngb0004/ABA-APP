/**
 * CSV for record exports (RFC 4180): every field quoted when needed, CRLF line ends. A text cell that
 * starts like a spreadsheet formula (= + - @, tab, carriage return) gets a leading apostrophe, so
 * opening the file in a spreadsheet never runs anything. Numbers are written as numbers.
 */
export type CsvCell = string | number | boolean | null | undefined;

const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(v: CsvCell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  const s = FORMULA_START.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: CsvCell[][]): string {
  for (const r of rows)
    if (r.length !== headers.length)
      throw new Error(`CSV row has ${r.length} cells, expected ${headers.length}`);
  return [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
