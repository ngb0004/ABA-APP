/**
 * Reads a session export (CSV, XLSX, XLSM, XLS) into a header row and rows of cell text.
 *
 * Data only: workbooks are read by SheetJS without macros (bookVBA: false, so .xlsm macros are never
 * loaded, let alone run) and without formulas (a formula cell gives its saved value). A cell is
 * never evaluated: "=HYPERLINK(...)" in a CSV is just text, and every value the import keeps is
 * checked against a strict format (date, time, number, CPT code, short staff code). Size, row, and
 * zip-bomb limits are checked before anything is parsed. Nothing read here is stored or logged.
 */
import * as XLSX from "xlsx";
import { checkZipSize, sniff } from "../assessments/extract/detect";
import { HttpError } from "../log";
import { normalizeHeader } from "./session-profiles";

export const MAX_SESSION_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_SESSION_ROWS = 5000;
const MAX_COLUMNS = 80;
const MAX_CELL = 200;
/** For the file picker. */
export const SESSION_IMPORT_ACCEPT = ".csv,.xlsx,.xlsm,.xls";

export type SessionFileFormat = "csv" | "xlsx" | "xls";
export type SessionTable = {
  format: SessionFileFormat;
  extension: string;
  /** Unique, trimmed header names ("Date (2)" for a repeat). */
  headers: string[];
  /** Data rows: the spreadsheet's row number (1-based) and one text per header. */
  rows: { row: number; cells: string[] }[];
};

const EXT: Record<string, SessionFileFormat> = { csv: "csv", xlsx: "xlsx", xlsm: "xlsx", xls: "xls" };

/** The upload's format from its name, checked against its bytes. */
export function sessionFileFormat(
  filename: string,
  data: Buffer,
): { format: SessionFileFormat; extension: string } {
  if (!data.length) throw new HttpError(400, "The file is empty");
  if (data.length > MAX_SESSION_FILE_BYTES) throw new HttpError(413, "File too large (5 MB max)");
  const extension = (/\.([A-Za-z0-9]{1,5})$/.exec(filename)?.[1] ?? "").toLowerCase();
  const format = EXT[extension];
  if (!format) throw new HttpError(400, "Upload a .csv or an Excel file (.xlsx, .xlsm, .xls)");
  const kind = sniff(data)?.kind;
  const ok = format === "csv" ? kind === "text" : format === "xlsx" ? kind === "xlsx" : kind === "xls";
  if (!ok) throw new HttpError(400, `The file's contents do not match its .${extension} name`);
  if (format === "xlsx") checkZipSize(data);
  return { format, extension };
}

/** Cell text for the import: trimmed, one line, at most MAX_CELL characters. */
const clean = (v: string) =>
  v
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, MAX_CELL);

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** A workbook cell as text: date-formatted numbers become "YYYY-MM-DD", "HH:MM", or both. */
function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null || cell.t === "e") return "";
  if (cell.t === "n" && typeof cell.v === "number" && cell.z && XLSX.SSF.is_date(cell.z)) {
    const d = XLSX.SSF.parse_date_code(cell.v);
    if (!d) return "";
    const day = `${pad(d.y, 4)}-${pad(d.m)}-${pad(d.d)}`;
    const time = `${pad(d.H)}:${pad(d.M)}`;
    if (cell.v < 1) return time;
    return Number.isInteger(cell.v) ? day : `${day} ${time}`;
  }
  if (cell.t === "n" && typeof cell.v === "number") return String(cell.v);
  return clean(String(cell.w ?? cell.v));
}

/** How many of a row's cells read like a session export's headers. */
function headerScore(cells: string[]): number {
  const words =
    /\b(client|learner|patient|date|dos|start|end|time|units?|cpt|code|service|procedure|provider|staff|status|duration|minutes|hours|location)\b/;
  return cells.filter((c) => c && words.test(normalizeHeader(c))).length;
}

/**
 * The first sheet as a table. The header row is the row (of the first 15) that reads most like
 * headers, so title lines above it ("Session report, printed ...") are passed over.
 */
export function readSessionTable(filename: string, data: Buffer): SessionTable {
  const { format, extension } = sessionFileFormat(filename, data);
  let wb: XLSX.WorkBook;
  try {
    if (format === "csv") {
      const text = data.toString("utf8").replace(/^﻿/, "");
      const first = text.split(/\r?\n/, 1)[0] ?? "";
      const FS =
        !first.includes(",") && first.includes("\t")
          ? "\t"
          : !first.includes(",") && first.includes(";")
            ? ";"
            : ",";
      // Every cell stays text (raw): nothing is converted, evaluated, or guessed by the reader.
      wb = XLSX.read(text, { type: "string", raw: true, dense: false, FS });
    } else
      wb = XLSX.read(data, {
        type: "buffer",
        bookVBA: false,
        cellFormula: false,
        cellHTML: false,
        cellNF: true,
        cellDates: false,
        sheetStubs: false,
      });
  } catch {
    throw new HttpError(400, "This file could not be read as a spreadsheet");
  }
  const name = wb.SheetNames[0];
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws?.["!ref"]) throw new HttpError(422, "The file has no rows");
  const range = XLSX.utils.decode_range(ws["!ref"]);
  const lastCol = Math.min(range.e.c, range.s.c + MAX_COLUMNS - 1);
  const rowCells = (r: number) => {
    const out: string[] = [];
    for (let c = range.s.c; c <= lastCol; c++) out.push(cellText(ws[XLSX.utils.encode_cell({ r, c })]));
    return out;
  };
  let headerRow = range.s.r;
  let bestScore = -1;
  for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + 14); r++) {
    const s = headerScore(rowCells(r));
    if (s > bestScore) {
      bestScore = s;
      headerRow = r;
    }
  }
  if (bestScore < 2)
    throw new HttpError(422, "No header row was found (a row naming the columns, such as Date and Units)");
  const seen = new Map<string, number>();
  const headers = rowCells(headerRow).map((h, i) => {
    const base = h || `Column ${i + 1}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n > 1 ? `${base} (${n})` : base;
  });
  // Rows that hold cells, from the cells themselves (a sheet's declared range can claim a million
  // empty rows).
  const filled = new Set<number>();
  for (const addr of Object.keys(ws)) {
    if (addr.startsWith("!")) continue;
    const { r, c } = XLSX.utils.decode_cell(addr);
    if (r > headerRow && c >= range.s.c && c <= lastCol && cellText(ws[addr])) filled.add(r);
    if (filled.size > MAX_SESSION_ROWS)
      throw new HttpError(413, `Too many rows (${MAX_SESSION_ROWS} max). Export a shorter date range.`);
  }
  const rows: SessionTable["rows"] = [...filled]
    .sort((a, b) => a - b)
    .map((r) => ({ row: r + 1, cells: rowCells(r) }));
  if (!rows.length) throw new HttpError(422, "The file has a header row but no sessions");
  return { format, extension, headers, rows };
}
