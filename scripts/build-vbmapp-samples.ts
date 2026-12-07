/**
 * Builds fixtures/vbmapp/sample_G_two_admins.xlsm: the fictional early learner of
 * sample_G_level1.xlsm with a second administration (tested 2026-11-30 by "AW"). Fictional data
 * only. The workbook is read and written as data (its macros are carried over as stored bytes,
 * never run). The cached totals for the new administration are set to the recomputed values, so
 * the sample parses without a totals mismatch.
 *
 *   pnpm exec tsx scripts/build-vbmapp-samples.ts
 *
 * After rebuilding, the demo upload whitelist (src/lib/demo.ts) picks the new hash up by name.
 */
import { readFileSync, writeFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { parseVbmappWorkbook } from "../src/lib/vbmapp/parse";

const SRC = "fixtures/vbmapp/sample_G_level1.xlsm";
const OUT = "fixtures/vbmapp/sample_G_two_admins.xlsm";
const NOW = new Date("2026-12-01T12:00:00Z");
/** Excel serial for 2026-11-30 (sample G's first test, 2026-10-31, is 46326). */
const ADMIN2_DATE = 46356;
/** Scoring cells marked in the second administration (fictional progress). */
const ADMIN2_CELLS = ["D58", "D59", "I59", "N58", "X58"];

const wb = XLSX.read(readFileSync(SRC), { type: "buffer", cellFormula: true, bookVBA: true });
const ws = wb.Sheets["Milestones Grid"]!;
ws["AT7"] = { t: "n", v: ADMIN2_DATE, z: ws["AT6"]?.z ?? "m/d/yyyy" };
ws["BD7"] = { t: "s", v: "AW" };
for (const a of ADMIN2_CELLS) {
  if (ws[a]?.v !== undefined) throw new Error(`${a} is already scored`);
  ws[a] = { ...ws[a], t: "n", v: 2 };
}

const write = () =>
  XLSX.write(wb, { type: "buffer", bookType: "xlsm", bookVBA: true, compression: true }) as Buffer;
// Bring the workbook's cached totals for administration 2 in line with the recomputed ones.
for (let round = 0; round < 5; round++) {
  const parsed = parseVbmappWorkbook(write(), { now: NOW });
  const mismatch = parsed.flags.find((f) => f.code === "totals_mismatch" && f.admin === 2);
  if (!mismatch) break;
  for (const m of mismatch.message.matchAll(
    /\(([A-Z]+\d+)\): workbook [^,]+, recomputed (-?\d+(?:\.\d+)?)/g,
  )) {
    const cell = ws[m[1]!] ?? { t: "n" };
    ws[m[1]!] = { ...cell, t: "n", v: Number(m[2]) };
  }
  const a2 = parsed.administrations.find((a) => a.adminNumber === 2)!;
  ws["AO7"] = { ...ws["AO7"], t: "n", v: a2.totals.total };
}

const buf = write();
const check = parseVbmappWorkbook(buf, { now: NOW });
const flags = check.flags.map((f) => f.code);
if (flags.some((c) => c !== "phi_present"))
  throw new Error(`Unexpected flags: ${check.flags.map((f) => f.message).join(" | ")}`);
writeFileSync(OUT, buf);
console.log(
  `${OUT}: ${check.administrations.map((a) => `admin ${a.adminNumber} ${a.testDate} total ${a.totals.total}`).join("; ")}`,
);
