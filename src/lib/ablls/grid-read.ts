/**
 * Turns an uploaded ABLLS-R grid into located tokens for grid-parse.ts. Data only: workbooks are
 * read with SheetJS without macros or formulas (rule 8), with cell fills (shaded boxes) and merged
 * cells; CSV as text; PDFs by their text layer, item by item with positions; images by local OCR
 * words with their boxes. Nothing read here is stored, logged, or sent anywhere.
 */
import * as XLSX from "xlsx";
import { looksLikePhiInNote } from "../rules-watch/text";
import { HttpError } from "../log";
import { PDF_LIMITS, readPdfPages, type PdfTextItem } from "../pdf/guard";
import type { OcrLine } from "../assessments/extract/read";
import type { GridToken } from "./grid-parse";

const MAX_ROWS = 600;
const MAX_COLS = 200;
const MAX_SHEETS = 20;
const MAX_TOKENS = 40_000;

/** A sheet's name in locations, unless it could be a person's name: then its number. */
function sheetLabel(name: string, n: number): string {
  const safe =
    /^[A-Za-z0-9 _.()-]{1,31}$/.test(name) &&
    !/\b[A-Z][a-z]+[ _,]+[A-Z][a-z]+\b/.test(name) &&
    !looksLikePhiInNote(name);
  return safe ? name : `Sheet ${n}`;
}

type Fill = { patternType?: string; fgColor?: { rgb?: string; theme?: number; tint?: number } };

/** A solid, non-white fill's color key ("2563EB", or "theme 4 +0.4" for a theme color). */
export function fillKey(s: unknown): string | null {
  const f = s as Fill | undefined;
  if (!f || !f.patternType || f.patternType === "none" || !f.fgColor) return null;
  const { rgb, theme, tint } = f.fgColor;
  if (rgb) {
    const hex = rgb.slice(-6).toUpperCase();
    return /^[0-9A-F]{6}$/.test(hex) && hex !== "FFFFFF" ? hex : null;
  }
  if (theme !== undefined) return theme === 0 && !tint ? null : `theme ${theme} ${(tint ?? 0).toFixed(2)}`;
  return null;
}

function dayOf(v: number): string {
  const d = XLSX.SSF.parse_date_code(v);
  return `${String(d.y).padStart(4, "0")}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}

export function sheetTokens(data: Buffer, format: "xlsx" | "xls" | "csv"): GridToken[] {
  let wb: XLSX.WorkBook;
  try {
    wb =
      format === "csv"
        ? XLSX.read(data.toString("utf8").replace(/^﻿/, ""), { type: "string", raw: true, dense: false })
        : XLSX.read(data, {
            type: "buffer",
            bookVBA: false,
            cellFormula: false,
            cellHTML: false,
            cellNF: true,
            cellDates: false,
            cellStyles: true,
            sheetStubs: true,
          });
  } catch {
    throw new HttpError(400, "This file could not be read as a spreadsheet");
  }
  const out: GridToken[] = [];
  wb.SheetNames.slice(0, MAX_SHEETS).forEach((name, si) => {
    const ws = wb.Sheets[name]!;
    if (!ws["!ref"]) return;
    const range = XLSX.utils.decode_range(ws["!ref"]);
    const label = format === "csv" ? null : sheetLabel(name, si + 1);
    // Merged cells: the top-left cell stands for the whole box; the others are skipped.
    const covered = new Set<string>();
    const span = new Map<string, number>();
    for (const m of ws["!merges"] ?? []) {
      span.set(XLSX.utils.encode_cell(m.s), m.e.c - m.s.c + 1);
      for (let r = m.s.r; r <= m.e.r; r++)
        for (let c = m.s.c; c <= m.e.c; c++) if (r !== m.s.r || c !== m.s.c) covered.add(`${r},${c}`);
    }
    for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + MAX_ROWS); r++)
      for (let c = range.s.c; c <= Math.min(range.e.c, range.s.c + MAX_COLS); c++) {
        if (covered.has(`${r},${c}`)) continue;
        const addr = XLSX.utils.encode_cell({ r, c });
        const cell = ws[addr] as (XLSX.CellObject & { s?: unknown }) | undefined;
        if (!cell) continue;
        const where = label ? `${label}!${addr}` : `cell ${addr}`;
        const base = { x: c, x1: c + (span.get(addr) ?? 1), y: r, h: 1, group: label ?? "sheet", where };
        let text = "";
        if (cell.t === "n" && typeof cell.v === "number")
          text = cell.z && XLSX.SSF.is_date(cell.z) ? dayOf(cell.v) : String(cell.v);
        else if (cell.t === "s" || cell.t === "d" || cell.t === "b")
          text = String(cell.w ?? cell.v ?? "").trim();
        const fill = format === "csv" ? null : fillKey(cell.s);
        if (text) out.push({ ...base, text });
        // A shaded empty cell is a box; a shaded cell with text (a key row) gives its color too.
        if (fill) out.push({ ...base, text: "", fill });
      }
  });
  return out.slice(0, MAX_TOKENS);
}

/** A PDF's text items as tokens; an item holding several words is split, each word placed in proportion. */
export function pdfItemTokens(pages: PdfTextItem[][]): GridToken[] {
  const out: GridToken[] = [];
  pages.forEach((items, p) => {
    for (const it of items) {
      const str = it.str;
      if (!str.trim()) continue;
      const x = it.transform[4]!;
      const base = it.transform[5]!;
      const h = it.height || Math.abs(it.transform[3]!) || 10;
      const w = it.width ?? str.length * h * 0.5;
      const per = str.length ? w / str.length : 0;
      for (const m of str.matchAll(/\S+/g)) {
        const wx = x + m.index! * per;
        out.push({
          text: m[0],
          x: wx,
          x1: wx + m[0].length * per,
          // PDF y grows upward; tokens grow downward.
          y: -(base + h / 2),
          h,
          group: `page ${p + 1}`,
          where: "",
        });
      }
    }
  });
  return located(out, "page");
}

/** OCR words as tokens. */
export function ocrTokens(lines: OcrLine[]): GridToken[] {
  const out: GridToken[] = [];
  for (const words of lines)
    for (const w of words)
      out.push({
        text: w.text.trim(),
        x: w.bbox.x0,
        x1: w.bbox.x1,
        y: (w.bbox.y0 + w.bbox.y1) / 2,
        h: Math.max(1, w.bbox.y1 - w.bbox.y0),
        group: "image",
        where: "",
        conf: Math.round(w.confidence),
      });
  return located(out, "image");
}

/**
 * Locations a BCBA can find for PDF and image tokens: "page 2, line 14" / "image, line 14",
 * lines counted top to bottom within the page.
 */
function located(tokens: GridToken[], kind: "page" | "image"): GridToken[] {
  const byGroup = new Map<string, GridToken[]>();
  for (const t of tokens) byGroup.set(t.group, [...(byGroup.get(t.group) ?? []), t]);
  for (const [group, ts] of byGroup) {
    ts.sort((a, b) => a.y - b.y || a.x - b.x);
    let line = 0;
    let lastY = -Infinity;
    let lastH = 0;
    for (const t of ts) {
      if (Math.abs(t.y - lastY) > Math.max(t.h, lastH) * 0.5) {
        line += 1;
        lastY = t.y;
        lastH = t.h;
      }
      t.where = kind === "page" ? `${group}, line ${line}` : `image, line ${line}`;
    }
  }
  return tokens.slice(0, MAX_TOKENS);
}

export async function pdfTokens(data: Buffer): Promise<GridToken[]> {
  return pdfItemTokens(await readPdfPages(data, PDF_LIMITS.assessment));
}
