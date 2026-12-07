/**
 * Reads a filled ABLLS-R skills grid from located tokens (spreadsheet cells, PDF text items, or OCR
 * words) into per-item scores per administration. Pure and deterministic; never the LLM.
 *
 * The grid: each item code ("C57") is followed on its row by where its score goes. What counts as
 * a score:
 *   - numbers: one score column per administration (left to right), e.g. a "?" template cell with
 *     a number typed in, or two columns for two administrations; "?", "-" or an empty cell means
 *     not scored; "N/A" means not scored;
 *   - shaded boxes (Excel): each item has one box per point. A box's fill color names the
 *     administration (from a key: a colored date row), and, as on the paper grid, counts for that
 *     administration and every later one.
 * Administration dates come from a "Date" column (the assessor/date key) or a labelled date.
 * Assessor initials are never read (they could be a name): the BCBA enters them.
 *
 * Anything that cannot be read with confidence is flagged with its location and proposed blank:
 * never guessed. What is kept: item codes, numbers, locations, colors, and flags; never the file's
 * text (a cell that is not a score keeps only a short digits-and-symbols echo, if that).
 */
import { addDays, type Day } from "../dates";
import { EARLIEST_DAY, FUTURE_TOLERANCE_DAYS } from "../assessments/validate";
import { normalizeLabel } from "../assessments/catalog";
import { splitCells, parseDay, type Line } from "../assessments/extract/lines";
import { DATE_LABEL, type Confidence, type ImportFlag } from "../assessments/extract/match";
import { detectPhi, type PhiFound } from "../assessments/extract/phi";
import { HttpError } from "../log";
import { parseItemCode, sectionOf, type AbllsLayout } from "./layout";

/** One located piece of text (or one shaded box) in a file. */
export type GridToken = {
  text: string;
  /** Left edge. Spreadsheets: the column index; PDFs and images: points or pixels. */
  x: number;
  /** Right edge (spreadsheets: last column of a merged cell, plus one). */
  x1: number;
  /** Vertical middle of the line, growing downward. Spreadsheets: the row index. */
  y: number;
  /** Line height (spreadsheets: 1). */
  h: number;
  /** Sheet, page, or image: tokens never pair across these. */
  group: string;
  where: string;
  /** OCR confidence, 0 to 100. */
  conf?: number;
  /** A shaded spreadsheet box: its fill color key. */
  fill?: string;
};

export type GridSource = "spreadsheet" | "pdf" | "image";

export type GridCellFlag =
  "unreadable" | "over_max" | "ocr_unsure" | "unknown_color" | "column_unclear" | "not_applicable";

export type GridCell = {
  /** Administration number, 1 first. */
  admin: number;
  /** The proposed score; null when not scored, or when it could not be read (flagged). */
  value: number | null;
  location: string;
  confidence: Confidence;
  flag: GridCellFlag | null;
  /** What was read when it was not used: digits and a few symbols only, never text. */
  read: string | null;
};

export type GridItem = {
  code: string;
  letter: string;
  item: number;
  max: number;
  location: string;
  cells: GridCell[];
};

export type GridAdministration = {
  admin: number;
  date: { value: Day; location: string } | null;
  /** Fill color of shaded boxes for this administration (Excel), e.g. "2563EB". */
  color: string | null;
};

export type AbllsGridProposal = {
  version: 1;
  source: GridSource;
  /** "numbers" or "shading": how scores were written. */
  mode: "numbers" | "shading";
  administrations: GridAdministration[];
  items: GridItem[];
  stats: { codes: number; scored: number; flagged: number; sections: string[] };
};

/** Fewer item codes than this and the file is not read as a grid (it may be an area table). */
export const MIN_GRID_CODES = 8;

const SAFE_ECHO = /^[0-9 .,+?*/#-]{1,8}$/;
const echo = (t: string) => (SAFE_ECHO.test(t.trim()) ? t.trim() : null);
const isBlank = (t: string) => /^(?:\?|-|–|—|_+|\.)$/.test(t.trim());
const isNa = (t: string) => /^n\s*\/?\s*a$/i.test(t.trim());

type Tol = { row: (a: GridToken, b: GridToken) => boolean; col: number; reach: (code: GridToken) => number };

function tolerances(source: GridSource, tokens: GridToken[]): Tol {
  if (source === "spreadsheet") return { row: (a, b) => a.y === b.y, col: 0.5, reach: () => 8 };
  const hs = tokens.map((t) => t.h).sort((a, b) => a - b);
  const h = hs[Math.floor(hs.length / 2)] || 10;
  return {
    row: (a, b) => Math.abs(a.y - b.y) <= Math.max(a.h, b.h) * 0.5,
    col: h * 1.1,
    reach: (code) => code.h * 16,
  };
}

/** Clusters x positions (sorted) into columns: a gap wider than tol starts a new one. */
function columns(xs: number[], tol: number): number[] {
  const sorted = [...new Set(xs)].sort((a, b) => a - b);
  const starts: number[] = [];
  let last = -Infinity;
  for (const x of sorted) {
    if (x - last > tol) starts.push(x);
    last = x;
  }
  return starts;
}
const columnOf = (starts: number[], x: number, tol: number) => {
  let k = -1;
  starts.forEach((s, i) => {
    if (x >= s - tol) k = i;
  });
  return k;
};

/** Tokens as lines (row by row, left to right), for the PHI checks; toks[i] are line i's tokens. */
export function tokenLines(tokens: GridToken[], source: GridSource): { lines: Line[]; toks: GridToken[][] } {
  const tol = tolerances(source, tokens);
  const lines: { group: string; toks: GridToken[] }[] = [];
  const text = tokens
    .filter((t) => !t.fill && t.text.trim())
    .sort((a, b) => a.group.localeCompare(b.group) || a.y - b.y || a.x - b.x);
  for (const t of text) {
    const l = lines.at(-1);
    if (l && l.group === t.group && tol.row(l.toks[0]!, t)) l.toks.push(t);
    else lines.push({ group: t.group, toks: [t] });
  }
  const toks = lines.map((l) => [...l.toks].sort((a, b) => a.x - b.x));
  return {
    toks,
    lines: toks.map((ts, i) => ({
      where: ts[0]!.where,
      group: lines[i]!.group,
      cells: ts.flatMap((t) =>
        splitCells(t.text).map((text) => ({
          text,
          where: t.where,
          ...(source === "spreadsheet" ? { col: t.x } : {}),
          ...(t.conf !== undefined ? { conf: t.conf } : {}),
        })),
      ),
    })),
  };
}

type Slot = { tok: GridToken; col: number };

/**
 * Reads the grid. Returns null when the file has fewer than MIN_GRID_CODES ABLLS-R item codes
 * (then it is not a grid, and the area-table import is tried instead).
 */
export function parseAbllsGrid(args: {
  layout: AbllsLayout;
  tokens: GridToken[];
  source: GridSource;
  asOf: Day;
}): {
  grid: AbllsGridProposal;
  flags: ImportFlag[];
  phi: PhiFound;
  administeredOn: GridAdministration["date"];
} | null {
  const { layout, source, asOf } = args;
  const tokens = args.tokens.filter((t) => t.fill || t.text.trim());
  const tol = tolerances(source, tokens);
  const flags: ImportFlag[] = [];

  // PHI: lines that carry a name, birth date, or ID. On such a line every cell that is not an item
  // code or a score (the label and its value) is never read; a grid row can share the line.
  const { lines, toks: lineToks } = tokenLines(tokens, source);
  const phi = detectPhi(lines);
  const gridLike = (t: string) => !!parseItemCode(t) || /^\d{1,2}$/.test(t.trim()) || isBlank(t) || isNa(t);
  const phiToks = new Set(
    lineToks.filter((_, i) => phi.lines.has(i)).flatMap((ts) => ts.filter((t) => !gridLike(t.text))),
  );

  // Item codes.
  const codes: {
    tok: GridToken;
    code: string;
    letter: string;
    item: number;
    max: number;
    /** OCR: the code was read unsurely, or with a look-alike ("Al8" for A18). */
    unsure: boolean;
  }[] = [];
  const unknown: string[] = [];
  for (const t of tokens) {
    if (t.fill) continue;
    let c = parseItemCode(t.text);
    let unsure = t.conf !== undefined && t.conf < 60;
    if (!c && source === "image") {
      // OCR reads a 1 as l, I, or |, and a 0 as O, in the item number.
      const m = /^([A-Za-z])([0-9lI|iOo]{1,2})$/.exec(t.text.trim());
      if (m) {
        c = parseItemCode(m[1]! + m[2]!.replace(/[lI|i]/g, "1").replace(/[Oo]/g, "0"));
        unsure = true;
      }
    }
    if (!c) continue;
    const sec = sectionOf(layout, c.letter);
    if (!sec) continue;
    const max = sec.max[c.item - 1];
    if (max === undefined) {
      unknown.push(t.where);
      continue;
    }
    codes.push({ tok: t, ...c, max, unsure });
  }
  if (codes.length < MIN_GRID_CODES) return null;
  const codeToks = new Set(codes.map((c) => c.tok));

  // The whole grid again on another sheet or page (a workbook with one sheet per administration):
  // the item codes would collide, and only the first sheet could be read. Refused with a plain
  // message instead of reading one administration and dropping the others.
  const firstGroup = new Map<string, string>();
  const elsewhere = new Map<string, number>();
  for (const c of codes) {
    const g = firstGroup.get(c.code);
    if (g === undefined) firstGroup.set(c.code, c.tok.group);
    else if (g !== c.tok.group) elsewhere.set(c.tok.group, (elsewhere.get(c.tok.group) ?? 0) + 1);
  }
  if ([...elsewhere.values()].some((n) => n >= MIN_GRID_CODES)) {
    const what = source === "spreadsheet" ? "sheet" : source === "pdf" ? "page" : "picture";
    throw new HttpError(
      422,
      `This file has the ABLLS-R grid on more than one ${what}, which usually means one ${what} per administration. Only one administration can be read from a file: save each ${what} as its own file and upload them one at a time (each is its own assessment), or enter the scores by hand.`,
    );
  }

  // Each code's row slots: tokens to its right on the same row, before the next code.
  const slots = new Map<(typeof codes)[number], GridToken[]>();
  for (const c of codes) {
    const rowCodes = codes
      .filter((o) => o.tok.group === c.tok.group && o !== c && o.tok.x > c.tok.x && tol.row(o.tok, c.tok))
      .map((o) => o.tok.x);
    const stop = Math.min(c.tok.x + tol.reach(c.tok), ...rowCodes);
    slots.set(
      c,
      tokens
        .filter(
          (t) =>
            !codeToks.has(t) &&
            t.group === c.tok.group &&
            t.x >= c.tok.x1 - (source === "spreadsheet" ? 0 : 1) &&
            t.x < stop &&
            tol.row(t, c.tok),
        )
        .sort((a, b) => a.x - b.x),
    );
  }

  // Numbers or shading? Numbers win when any item has a score-like token.
  // Words (a title or section name beside a code) are never a score.
  const scoreLike = (t: GridToken) => !t.fill && !phiToks.has(t) && !/[A-Za-z]{3,}/.test(t.text);
  const anyNumbers = [...slots.values()].some((ts) =>
    ts.some((t) => scoreLike(t) && /^\d+(?:[ ,;]+\d+)*$/.test(t.text.trim())),
  );
  const anyFill = [...slots.values()].some((ts) => ts.some((t) => t.fill));
  const mode: AbllsGridProposal["mode"] = !anyNumbers && anyFill ? "shading" : "numbers";

  // The administration key: dates in a "Date" column, or labelled dates.
  const keyRows = dateKey(tokens, tol, phiToks, codeToks);
  const okDate = (d: Day) => d >= EARLIEST_DAY && d <= addDays(asOf, FUTURE_TOLERANCE_DAYS);
  const future = keyRows.filter((r) => !okDate(r.date));
  if (future.length)
    flags.push({
      code: "date_in_future",
      severity: "warn",
      message:
        "An administration date in the file is in the future and was not used. Enter the date by hand.",
      locations: future.map((r) => r.where),
    });

  // Per (group, section): which score column each slot is in (numbers mode).
  const colStarts = new Map<string, number[]>();
  if (mode === "numbers") {
    const xs = new Map<string, number[]>();
    for (const [c, ts] of slots) {
      const k = `${c.tok.group}|${c.letter}`;
      // "N/A" is a note on an item, not a score column: a stray one beside a score must not make
      // its section look like it has an extra administration.
      for (const t of ts) if (scoreLike(t) && !isNa(t.text)) xs.set(k, [...(xs.get(k) ?? []), t.x]);
    }
    for (const [k, v] of xs) colStarts.set(k, columns(v, tol.col));
  }
  // How many score columns the grid has: what most sections have (ties go to more columns). A
  // section that differs is decided on its own (left blank and flagged), never the whole grid.
  const tally = new Map<number, number>();
  for (const s of colStarts.values()) tally.set(s.length, (tally.get(s.length) ?? 0) + 1);
  const columnCount = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;

  // Shading: colors in order of the key, else of first appearance.
  const keyColors = keyRows.map((r) => r.color).filter((c): c is string => !!c);
  const boxColors: string[] = [];
  if (mode === "shading")
    for (const c of [...codes].sort((a, b) => a.tok.group.localeCompare(b.tok.group) || a.tok.y - b.tok.y))
      for (const t of slots.get(c)!) if (t.fill && !boxColors.includes(t.fill)) boxColors.push(t.fill);
  const colorOrder = mode === "shading" ? (keyColors.length ? keyColors : boxColors) : [];
  if (mode === "shading" && !keyColors.length && boxColors.length > 1)
    flags.push({
      code: "grid_colors_without_key",
      severity: "warn",
      message:
        "The grid uses more than one shading color but has no colored date key, so the administrations are numbered in the order their colors first appear. Check each administration's scores.",
      locations: [],
    });

  const adminCount = Math.max(1, keyRows.length, mode === "numbers" ? columnCount : colorOrder.length);
  if (mode === "numbers" && keyRows.length && columnCount > keyRows.length)
    flags.push({
      code: "grid_columns_unclear",
      severity: "warn",
      message: `Some items have ${columnCount} score columns but the file lists ${keyRows.length} administration date${keyRows.length === 1 ? "" : "s"}. Check which administration each column is.`,
      locations: [],
    });

  const administrations: GridAdministration[] = Array.from({ length: adminCount }, (_, i) => {
    const r = keyRows[i];
    return {
      admin: i + 1,
      date: r && okDate(r.date) ? { value: r.date, location: r.where } : null,
      color: mode === "shading" ? (colorOrder[i] ?? null) : null,
    };
  });

  // Items.
  const seen = new Map<string, string>();
  const repeats: string[] = [];
  const unclearSections = new Set<string>();
  const items: GridItem[] = [];
  for (const c of [...codes].sort((a, b) => a.letter.localeCompare(b.letter) || a.item - b.item)) {
    if (seen.has(c.code)) {
      repeats.push(c.tok.where);
      continue;
    }
    seen.set(c.code, c.tok.where);
    const ts = slots.get(c)!.filter(scoreLike);
    const cells: GridCell[] =
      mode === "numbers"
        ? numberCells(
            c,
            ts,
            colStarts.get(`${c.tok.group}|${c.letter}`) ?? [],
            adminCount,
            tol,
            unclearSections,
          )
        : shadingCells(c, slots.get(c)!, colorOrder, adminCount);
    // A code read unsurely: its scores need a second look even when the digits were clear.
    if (c.unsure)
      for (const x of cells)
        if (x.value !== null && x.confidence === "high")
          Object.assign(x, { confidence: "medium", flag: x.flag ?? "ocr_unsure" });
    items.push({ code: c.code, letter: c.letter, item: c.item, max: c.max, location: c.tok.where, cells });
  }
  // A printed or photographed section whose item code could not be read: the item is listed,
  // blank and flagged, so its scores are entered from the file (or left blank), never skipped.
  if (source !== "spreadsheet") {
    for (const letter of new Set(items.map((i) => i.letter))) {
      const s = sectionOf(layout, letter)!;
      s.max.forEach((max, k) => {
        const code = `${letter}${k + 1}`;
        if (seen.has(code)) return;
        const location = `section ${letter}: item code not found in the file`;
        items.push({
          code,
          letter,
          item: k + 1,
          max,
          location,
          cells: Array.from({ length: adminCount }, (_, a) => ({
            admin: a + 1,
            value: null,
            location,
            confidence: "low" as const,
            flag: "unreadable" as const,
            read: null,
          })),
        });
      });
    }
    items.sort((a, b) => a.letter.localeCompare(b.letter) || a.item - b.item);
  }

  // Flagged and left blank (must be resolved), and read but unsure (a second look).
  const flagged = items.flatMap((i) =>
    i.cells.filter((x) => x.flag && x.flag !== "not_applicable" && x.value === null),
  );
  const unsure = items.flatMap((i) => i.cells.filter((x) => x.flag === "ocr_unsure" && x.value !== null));
  if (flagged.length)
    flags.push({
      code: "grid_flagged_cells",
      severity: "warn",
      message: `${flagged.length} score${flagged.length === 1 ? "" : "s"} could not be read with confidence and ${flagged.length === 1 ? "is" : "are"} left blank. Enter each one from the file, or leave it blank if it was not scored.`,
      locations: [...new Set(flagged.map((f) => f.location))].slice(0, 30),
    });
  if (unsure.length)
    flags.push({
      code: "grid_flagged_cells",
      severity: "info",
      message: `${unsure.length} score${unsure.length === 1 ? " was" : "s were"} read from the picture with less certainty and ${unsure.length === 1 ? "is" : "are"} marked for a second look.`,
      locations: [...new Set(unsure.map((f) => f.location))].slice(0, 30),
    });
  if (unclearSections.size)
    flags.push({
      code: "grid_columns_unclear",
      severity: "warn",
      message: `In section${unclearSections.size === 1 ? "" : "s"} ${[...unclearSections].join(", ")} the scores do not line up with the administration columns, so they are left blank. Enter them from the file.`,
      locations: [],
    });
  if (repeats.length)
    flags.push({
      code: "duplicate_scale",
      severity: "warn",
      message:
        "Some item codes appear more than once. The first of each was read; check the others in the file.",
      locations: repeats.slice(0, 30),
    });
  if (unknown.length)
    flags.push({
      code: "grid_unknown_codes",
      severity: "info",
      message: "Some codes are not items on the ABLLS-R grid and were skipped.",
      locations: unknown.slice(0, 30),
    });
  if (phi.where.length) {
    const kinds = [
      phi.phi.name && "a name",
      phi.phi.dob && "a date of birth",
      phi.phi.memberId && "an ID number",
    ].filter(Boolean) as string[];
    flags.unshift({
      code: "phi_present",
      severity: "warn",
      message: `The file contains ${kinds.join(" and ").replace(/ and (?=.* and )/, ", ")}. ${kinds.length > 1 ? "They were" : "It was"} not read or stored.`,
      locations: phi.where,
    });
  }
  const scored = items.filter((i) => i.cells.some((x) => x.value !== null)).length;
  if (!scored && !flagged.length)
    flags.push({
      code: "no_scores_found",
      severity: "warn",
      message: "The grid's item codes were found, but no scores. Enter the scores by hand below.",
      locations: [],
    });
  return {
    grid: {
      version: 1,
      source,
      mode,
      administrations,
      items,
      stats: {
        codes: seen.size,
        scored,
        flagged: flagged.length,
        sections: [...new Set(items.map((i) => i.letter))],
      },
    },
    flags,
    phi: phi.phi,
    administeredOn: administrations[0]?.date ?? null,
  };
}

function numberCells(
  c: { code: string; letter: string; max: number; tok: GridToken },
  ts: GridToken[],
  starts: number[],
  adminCount: number,
  tol: Tol,
  unclear: Set<string>,
): GridCell[] {
  const cells: GridCell[] = Array.from({ length: adminCount }, (_, i) => ({
    admin: i + 1,
    value: null,
    location: c.tok.where,
    confidence: "high" as Confidence,
    flag: null,
    read: null,
  }));
  // A section with fewer columns than administrations: which administration a column is, is unknown.
  const aligned = starts.length === adminCount || adminCount === 1;
  const slots: Slot[] = [];
  for (const t of ts) {
    const parts = t.text.trim().split(/[ ,;]+/);
    const col = columnOf(starts, t.x, tol.col);
    if (parts.length > 1 && parts.every((p) => /^\d+$/.test(p)))
      // "2 3" in one cell: consecutive administrations from this column on.
      parts.forEach((p, k) => slots.push({ tok: { ...t, text: p }, col: col + k }));
    else slots.push({ tok: t, col });
  }
  for (const { tok, col } of slots) {
    const admin = aligned ? (adminCount === 1 ? 0 : col) : -1;
    if (admin < 0 || admin >= adminCount) {
      if (!isBlank(tok.text)) {
        unclear.add(c.letter);
        const cell = cells.find((x) => x.value === null && !x.flag) ?? cells[0]!;
        Object.assign(cell, {
          location: tok.where,
          confidence: "low",
          flag: "column_unclear",
          read: echo(tok.text),
        });
      }
      continue;
    }
    const cell = cells[admin]!;
    if (cell.flag || cell.value !== null) {
      // Two things in one administration's column for one item.
      Object.assign(cell, {
        value: null,
        location: tok.where,
        confidence: "low",
        flag: "unreadable",
        read: null,
      });
      continue;
    }
    cell.location = tok.where;
    const text = tok.text.trim();
    if (isBlank(text)) continue;
    if (isNa(text)) {
      Object.assign(cell, { flag: "not_applicable" });
      continue;
    }
    if (!/^\d+$/.test(text)) {
      Object.assign(cell, { confidence: "low", flag: "unreadable", read: echo(text) });
      continue;
    }
    const v = Number(text);
    if (v > c.max) {
      Object.assign(cell, { confidence: "low", flag: "over_max", read: text });
      continue;
    }
    if (tok.conf !== undefined && tok.conf < 60) {
      Object.assign(cell, { confidence: "low", flag: "unreadable", read: text });
      continue;
    }
    cell.value = v;
    if (tok.conf !== undefined && tok.conf < 85)
      Object.assign(cell, { confidence: "medium", flag: "ocr_unsure" });
  }
  return cells;
}

function shadingCells(
  c: { code: string; max: number; tok: GridToken },
  ts: GridToken[],
  colorOrder: string[],
  adminCount: number,
): GridCell[] {
  const boxes = ts.filter((t) => t.fill);
  const strange = boxes.filter((b) => !colorOrder.includes(b.fill!));
  const where = boxes[0]?.where ?? c.tok.where;
  return Array.from({ length: adminCount }, (_, i) => {
    const base: GridCell = {
      admin: i + 1,
      value: null,
      location: where,
      confidence: "high",
      flag: null,
      read: null,
    };
    if (strange.length)
      return { ...base, location: strange[0]!.where, confidence: "low", flag: "unknown_color" };
    // A box counts for its own administration and every later one (the paper grid is cumulative).
    const n = boxes.filter((b) => colorOrder.indexOf(b.fill!) <= i).length;
    if (n > c.max) return { ...base, confidence: "low", flag: "over_max", read: String(n) };
    return { ...base, value: n || (boxes.length ? 0 : null) };
  });
}

type KeyRow = { date: Day; where: string; color: string | null };

/**
 * The administration key: dates under a "Date" heading (same column, rows below it, until a gap
 * of more than two rows), each row's fill color if any. Else dates after a date label
 * ("Assessment date: …"). Lines with PHI (a birth date) are never used.
 */
function dateKey(tokens: GridToken[], tol: Tol, phiToks: Set<GridToken>, codeToks: Set<GridToken>): KeyRow[] {
  const text = tokens.filter((t) => !t.fill && !codeToks.has(t) && !phiToks.has(t));
  const heads = text.filter((t) =>
    /^(?:dates?|date administered|assessment dates?|administration dates?)$/.test(normalizeLabel(t.text)),
  );
  for (const head of heads) {
    const below = text
      .filter((t) => t.group === head.group && t.y > head.y && Math.abs(t.x - head.x) <= Math.max(tol.col, 1))
      .sort((a, b) => a.y - b.y);
    const rows: KeyRow[] = [];
    let lastY = head.y;
    const gap = tol.col < 1 ? 3 : head.h * 3.5;
    for (const t of below) {
      if (t.y - lastY > gap) break;
      const d = parseDay(t.text);
      if (!d) continue;
      lastY = t.y;
      const fill = tokens.find((f) => f.fill && f.group === t.group && tol.row(f, t))?.fill ?? null;
      rows.push({ date: d, where: t.where, color: fill });
    }
    if (rows.length) return rows;
  }
  const out: KeyRow[] = [];
  const sorted = [...text].sort((a, b) => a.group.localeCompare(b.group) || a.y - b.y || a.x - b.x);
  sorted.forEach((t) => {
    const label = normalizeLabel(t.text.replace(/:$/, ""));
    if (!DATE_LABEL.test(label)) return;
    const next = sorted.find((n) => n.group === t.group && tol.row(n, t) && n.x > t.x && parseDay(n.text));
    if (next) out.push({ date: parseDay(next.text)!, where: next.where, color: null });
  });
  return out;
}
