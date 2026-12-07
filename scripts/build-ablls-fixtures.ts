/**
 * Generates the synthetic ABLLS-R skills grid samples in fixtures/assessments/, used by the tests
 * and offered as demo samples. Yoma's own drawing of the grid's structure (lettered sections, item
 * codes, a score place per item, an assessor/date key): never item wording or protocol text
 * (CLAUDE.md rule 9). The scores are Bravo Testchild's fictional ones (seed/synthetic/ablls-sample.ts),
 * two administrations, so importing a sample adds the second one to the seeded first.
 *
 *   pnpm exec tsx scripts/build-ablls-fixtures.ts
 *
 *   ablls_r_grid.xlsx   shaded boxes, one color per administration, with a colored date key
 *   ablls_r_grid.csv    a number per administration beside each item code
 *   ablls_r_grid.pdf    the same numbers, printed (PDF text layer)
 *   ablls_r_grid.png    sections A to C as a picture (read with OCR)
 *
 * The workbook and CSV are byte-for-byte reproducible; the PDF and PNG carry rendering details,
 * so commit regenerated files together. Files are read-only (chmod 444) like the other fixtures.
 */
import { chmodSync, existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { loadAbllsLayout, type AbllsSection } from "../src/lib/ablls/layout";
import { zipFiles } from "../src/lib/zip";
import { BRAVO_ABLLS_BY, BRAVO_ABLLS_DATES, bravoAbllsScores } from "../seed/synthetic/ablls-sample";

const DIR = path.join(process.cwd(), "fixtures/assessments");
const NOTICE = "Yoma synthetic sample: fictional scores for testing, not a real report";
const LEARNER = "Bravo Testchild";
const COLORS = ["2563EB", "16A34A"] as const;

const layout = loadAbllsLayout();
const scores = new Map(bravoAbllsScores(layout).map((s) => [s.code, s.scores]));
const usDate = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
const bands = [layout.sections.slice(0, 9), layout.sections.slice(9, 18), layout.sections.slice(18)];

const esc = (s: string | number) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// ---------------------------------------------------------------- Excel: shaded boxes

function colName(c: number): string {
  let s = "";
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function workbook(): Buffer {
  // style ids: 0 plain, 1 box, 2 box blue, 3 box green, 4 key blue, 5 key green
  const cells = new Map<string, { r: number; c: number; xml: string }>();
  const merges: string[] = [];
  const put = (r: number, c: number, xml: string) => cells.set(`${r},${c}`, { r, c, xml });
  const text = (r: number, c: number, t: string, s = 0) =>
    put(
      r,
      c,
      `<c r="${colName(c)}${r + 1}" t="inlineStr"${s ? ` s="${s}"` : ""}><is><t>${esc(t)}</t></is></c>`,
    );
  const box = (r: number, c: number, s: number) => put(r, c, `<c r="${colName(c)}${r + 1}" s="${s}"/>`);

  text(0, 0, NOTICE);
  text(1, 0, "Name:");
  text(1, 2, LEARNER);
  text(2, 0, "ABLLS-R skills tracking grid");
  text(4, 0, "Administration");
  text(4, 2, "Date");
  text(4, 4, "Assessor");
  BRAVO_ABLLS_DATES.forEach((d, i) => {
    text(5 + i, 0, String(i + 1));
    text(5 + i, 2, usDate(d), 4 + i);
    text(5 + i, 4, BRAVO_ABLLS_BY);
  });

  // Each section: its code column, four box columns, a gap. Items run upward from the band's foot.
  let top = 9;
  for (const band of bands) {
    const height = Math.max(...band.map((s) => s.max.length));
    const foot = top + height - 1;
    band.forEach((s, k) => {
      const c0 = k * 6;
      s.max.forEach((m, i) => {
        const r = foot - i;
        const code = `${s.letter}${i + 1}`;
        text(r, c0, code);
        const [first, second] = scores.get(code) ?? [0, 0];
        const per = 4 / m; // columns per box
        for (let b = 0; b < m; b++) {
          const c = c0 + 1 + b * per;
          const style = b < first ? 2 : b < second ? 3 : 1;
          box(r, c, style);
          for (let x = 1; x < per; x++) box(r, c + x, 1);
          if (per > 1) merges.push(`${colName(c)}${r + 1}:${colName(c + per - 1)}${r + 1}`);
        }
      });
      text(foot + 1, c0, s.letter);
      text(foot + 1, c0 + 1, s.name);
    });
    top = foot + 4;
  }

  const rows = new Map<number, string[]>();
  for (const { r, xml } of [...cells.values()].sort((a, b) => a.r - b.r || a.c - b.c))
    rows.set(r, [...(rows.get(r) ?? []), xml]);
  const sheetData = [...rows.entries()].map(([r, xs]) => `<row r="${r + 1}">${xs.join("")}</row>`).join("");
  const cols = Array.from(
    { length: 54 },
    (_, c) =>
      `<col min="${c + 1}" max="${c + 1}" width="${c % 6 === 0 ? 5 : c % 6 === 5 ? 1.5 : 2.2}" customWidth="1"/>`,
  ).join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${sheetData}</sheetData><mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells></worksheet>`;
  const fill = (rgb: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const thin =
    '<left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/>';
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill(COLORS[0])}${fill(COLORS[1])}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${thin}</border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const files: Record<string, string> = {
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="ABLLS-R grid" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": styles,
  };
  return zipFiles(Object.entries(files).map(([name, t]) => ({ name, data: Buffer.from(t, "utf8") })));
}

// ---------------------------------------------------------------- CSV: numbers per administration

function csv(): string {
  const grid: string[][] = [];
  const set = (r: number, c: number, v: string) => {
    while (grid.length <= r) grid.push([]);
    grid[r]![c] = v;
  };
  set(0, 0, NOTICE);
  set(1, 0, "Name:");
  set(1, 2, LEARNER);
  set(2, 0, "DOB:");
  set(2, 2, "01/01/2020");
  set(3, 0, "ABLLS-R skills tracking grid");
  set(5, 0, "Administration");
  set(5, 2, "Date");
  set(5, 4, "Assessor");
  BRAVO_ABLLS_DATES.forEach((d, i) => {
    set(6 + i, 0, String(i + 1));
    set(6 + i, 2, usDate(d));
    set(6 + i, 4, BRAVO_ABLLS_BY);
  });
  let top = 10;
  for (const band of bands) {
    const height = Math.max(...band.map((s) => s.max.length));
    const foot = top + height - 1;
    band.forEach((s, k) => {
      const c0 = k * 4;
      s.max.forEach((_, i) => {
        const code = `${s.letter}${i + 1}`;
        set(foot - i, c0, code);
        const sc = scores.get(code);
        if (sc) {
          set(foot - i, c0 + 1, String(sc[0]));
          set(foot - i, c0 + 2, String(sc[1]));
        }
      });
      set(foot + 1, c0, `${s.letter} ${s.name}`);
    });
    top = foot + 4;
  }
  const width = Math.max(...grid.map((r) => r.length));
  const cell = (v: string | undefined) =>
    v === undefined ? "" : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return grid.map((r) => Array.from({ length: width }, (_, c) => cell(r[c])).join(",")).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- PDF and picture: our own drawing

function sectionHtml(s: AbllsSection, height: number) {
  const rows = s.max
    .map((_, i) => {
      const code = `${s.letter}${i + 1}`;
      const sc = scores.get(code);
      return `<tr><td class="code">${code}</td><td>${sc ? sc[0] : ""}</td><td>${sc ? sc[1] : ""}</td></tr>`;
    })
    .reverse()
    .join("");
  const pad = `<tr><td class="code">&nbsp;</td><td></td><td></td></tr>`.repeat(height - s.max.length);
  return `<div class="sec"><table>${pad}${rows}</table><div class="name">${s.letter} ${esc(s.name)}</div></div>`;
}

function gridHtml(which: AbllsSection[][], big: boolean) {
  const key = `<table class="key"><tr><th>Administration</th><th>Date</th><th>Assessor</th></tr>${BRAVO_ABLLS_DATES.map(
    (d, i) => `<tr><td>${i + 1}</td><td>${usDate(d)}</td><td>${BRAVO_ABLLS_BY}</td></tr>`,
  ).join("")}</table>`;
  const bandsHtml = which
    .map((band) => {
      const height = Math.max(...band.map((s) => s.max.length));
      return `<div class="band">${band.map((s) => sectionHtml(s, height)).join("")}</div>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: Letter landscape; margin: 0.4in; }
    body { font-family: ${big ? "'DejaVu Sans', " : ""}Arial, Helvetica, sans-serif; color: #111; background: #fff; margin: ${big ? "24px" : "0"}; font-size: ${big ? 22 : 9}px; }
    h1 { font-size: ${big ? 28 : 14}px; margin: 0 0 4px; }
    .notice { font-size: ${big ? 18 : 9}px; color: #444; margin-bottom: 8px; }
    .key { border-collapse: collapse; margin-bottom: 10px; }
    .key th, .key td { text-align: left; padding: 1px 14px 1px 0; }
    .band { display: flex; align-items: flex-end; gap: ${big ? 90 : 12}px; break-after: page; margin-bottom: 12px; }
    .sec table { border-collapse: collapse; }
    .sec td { border: ${big ? "none" : "1px solid #94a3b8"}; width: ${big ? 56 : 16}px; height: ${big ? 34 : 9}px; padding: 0 2px; text-align: center; line-height: ${big ? 34 : 9}px; }
    .sec td.code { width: ${big ? 64 : 24}px; text-align: left; border: none; }
    .name { font-size: ${big ? 16 : 7}px; width: ${big ? 160 : 60}px; margin-top: 2px; height: 3.6em; overflow: hidden; }
  </style></head><body>
    <h1>ABLLS-R skills tracking grid</h1>
    <div class="notice">${esc(NOTICE)}</div>
    ${key}${bandsHtml}
  </body></html>`;
}

function save(name: string, data: Buffer | string) {
  const file = path.join(DIR, name);
  if (existsSync(file)) {
    chmodSync(file, 0o644);
    unlinkSync(file);
  }
  writeFileSync(file, data);
  chmodSync(file, 0o444);
  console.log(`wrote fixtures/assessments/${name}`);
}

async function main() {
  mkdirSync(DIR, { recursive: true });
  save("ablls_r_grid.xlsx", workbook());
  save("ablls_r_grid.csv", csv());
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(gridHtml(bands, false));
    save("ablls_r_grid.pdf", await page.pdf({ format: "Letter", landscape: true, printBackground: true }));
    const shot = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 1 });
    await shot.setContent(gridHtml([layout.sections.slice(0, 3)], true));
    save("ablls_r_grid.png", await shot.screenshot({ fullPage: true }));
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
