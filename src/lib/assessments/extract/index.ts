/**
 * Score import for assessments other than VB-MAPP: check the file's real type, read it into
 * located lines, and propose scores for the chosen assessment type. Deterministic code and
 * local OCR only; no report content ever goes to the AI. The result holds catalog keys,
 * numbers, locations, and flags, never the file's text.
 *
 * ABLLS-R files are first read as a skills grid (item codes with their scores, per
 * administration: src/lib/ablls); a file without enough item codes is read as an area table.
 */
import type { Day } from "../../dates";
import { ABLLS_TYPE_KEY, abllsLayout } from "../../ablls/layout";
import { parseAbllsGrid, type GridSource, type GridToken } from "../../ablls/grid-parse";
import { ocrTokens, pdfTokens, sheetTokens } from "../../ablls/grid-read";
import type { Catalog, CatalogType } from "../catalog";
import { detectFormat, type DetectedFile } from "./detect";
import { proposeScores, type ImportFormat, type Proposal } from "./match";
import { ocrLinesToLines, ocrWords, readLines } from "./read";
import type { Line } from "./lines";

export { IMPORT_ACCEPT, MAX_IMPORT_BYTES, detectFormat } from "./detect";
export type { Proposal, ProposedScore, ImportFlag, Confidence, ImportFormat } from "./match";

/** A grid's tokens, and the lines for the area-table fallback when that can reuse the reading (OCR). */
async function gridInput(
  format: ImportFormat,
  data: Buffer,
): Promise<{ tokens: GridToken[]; source: GridSource; lines?: Line[] } | null> {
  switch (format) {
    case "xlsx":
    case "xls":
    case "csv":
      return { tokens: sheetTokens(data, format), source: "spreadsheet" };
    case "pdf":
      return { tokens: await pdfTokens(data), source: "pdf" };
    case "image": {
      const words = await ocrWords(data);
      return { tokens: ocrTokens(words), source: "image", lines: ocrLinesToLines(words) };
    }
    default:
      return null;
  }
}

export async function extractAssessmentFile(args: {
  filename: string;
  data: Buffer;
  catalog: Catalog;
  type: CatalogType;
  module: string | null;
  asOf: Day;
}): Promise<{ file: DetectedFile; proposal: Proposal }> {
  const file = detectFormat(args.filename, args.data);
  let lines: Line[] | undefined;
  if (args.type.key === ABLLS_TYPE_KEY) {
    const input = await gridInput(file.format, args.data);
    if (input) {
      const read = parseAbllsGrid({
        layout: abllsLayout(),
        tokens: input.tokens,
        source: input.source,
        asOf: args.asOf,
      });
      if (read)
        return {
          file,
          proposal: {
            version: 1,
            format: file.format,
            typeKey: args.type.key,
            module: null,
            scores: [],
            grid: read.grid,
            administeredOn: read.administeredOn,
            form: null,
            respondent: null,
            phi: read.phi,
            flags: read.flags,
            stats: { lines: 0, scales: args.type.scales.length, matched: read.grid.stats.scored },
          },
        };
      lines = input.lines;
    }
  }
  lines ??= await readLines(file.format, args.data);
  const proposal = proposeScores({
    catalog: args.catalog,
    type: args.type,
    module: args.module,
    format: file.format,
    lines,
    asOf: args.asOf,
  });
  return { file, proposal };
}
