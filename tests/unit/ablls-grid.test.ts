/**
 * ABLLS-R skills grid import: the fictional sample files (fixtures/assessments/ablls_r_grid.*,
 * scripts/build-ablls-fixtures.ts) read back as Bravo Testchild's item scores, per administration;
 * unreadable cells are flagged, never guessed. Also the goal mapping and the grid drawing.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { catalogType, loadAssessmentCatalog } from "@/lib/assessments/catalog";
import { extractAssessmentFile, type Proposal } from "@/lib/assessments/extract";
import { loadAbllsLayout } from "@/lib/ablls/layout";
import { parseAbllsGrid, type GridToken } from "@/lib/ablls/grid-parse";
import { fillKey, sheetTokens } from "@/lib/ablls/grid-read";
import { renderAbllsGridSvg } from "@/lib/ablls/grid-svg";
import { sectionTotals } from "@/lib/ablls/totals";
import { goalDomainsFor, loadGoalMapping, parseGoalMapping } from "@/lib/goals/mapping";
import { BRAVO_ABLLS_DATES, BRAVO_ABLLS_SECTIONS, bravoAbllsScores } from "../../seed/synthetic/ablls-sample";

const catalog = loadAssessmentCatalog();
const layout = loadAbllsLayout();
const AS_OF = "2026-10-30";
const expected = bravoAbllsScores(layout);
const fixture = (f: string) => readFileSync(`fixtures/assessments/${f}`);

async function extract(file: string): Promise<Proposal> {
  const { proposal } = await extractAssessmentFile({
    filename: file,
    data: fixture(file),
    catalog,
    type: catalogType(catalog, "ablls_r")!,
    module: null,
    asOf: AS_OF,
  });
  return proposal;
}

/** code → [admin 1 value, admin 2 value] as proposed. */
function readBack(p: Proposal) {
  const out = new Map<string, (number | null)[]>();
  for (const it of p.grid!.items)
    out.set(
      it.code,
      [1, 2].map((a) => it.cells.find((c) => c.admin === a)?.value ?? null),
    );
  return out;
}

function mismatches(p: Proposal, letters: string[], blankIsZero = false) {
  const got = readBack(p);
  const bad: string[] = [];
  for (const e of expected) {
    if (!letters.includes(e.code.replace(/\d+$/, ""))) continue;
    const g = got.get(e.code) ?? [null, null];
    e.scores.forEach((want, i) => {
      const v = g[i] ?? (blankIsZero ? 0 : null);
      if (v !== want) bad.push(`${e.code}@${i + 1}: ${v} ≠ ${want}`);
    });
  }
  return bad;
}

const totalsFor = (p: Proposal, admin: number) =>
  sectionTotals(
    layout,
    p.grid!.items.flatMap((it) => {
      const v = it.cells.find((c) => c.admin === admin)?.value;
      return v === null || v === undefined ? [] : [{ code: it.code, value: v }];
    }),
  );
const points = (t: ReturnType<typeof sectionTotals>) => ({
  total: t.total.value,
  sections: t.sections.map((s) => [s.letter, s.value, s.possible, s.percent]),
});
const expectedTotals = (admin: 0 | 1) =>
  sectionTotals(
    layout,
    expected.map((e) => ({ code: e.code, value: e.scores[admin] })),
  );

describe("ABLLS-R grid import: the sample files", () => {
  it("CSV: a number per administration, both dates from the key, every item read", async () => {
    const p = await extract("ablls_r_grid.csv");
    expect(p.scores).toEqual([]);
    expect(p.grid).toMatchObject({ source: "spreadsheet", mode: "numbers" });
    expect(p.grid!.administrations.map((a) => a.date?.value)).toEqual([...BRAVO_ABLLS_DATES]);
    expect(p.administeredOn?.value).toBe(BRAVO_ABLLS_DATES[0]);
    expect(mismatches(p, BRAVO_ABLLS_SECTIONS)).toEqual([]);
    expect(p.grid!.stats.sections).toEqual(layout.sections.map((x) => x.letter));
    expect(p.grid!.stats.codes).toBe(544);
    // The fictional name and birth date in the header are detected, and never stored.
    expect(p.phi).toMatchObject({ name: true, dob: true });
    expect(p.flags.map((f) => f.code)).toContain("phi_present");
    expect(JSON.stringify(p)).not.toMatch(/Testchild|01\/01\/2020/);
    expect(totalsFor(p, 2)).toEqual(expectedTotals(1));
  });

  it("Excel: shaded boxes, one color per administration from the date key (cumulative)", async () => {
    const p = await extract("ablls_r_grid.xlsx");
    expect(p.grid).toMatchObject({ source: "spreadsheet", mode: "shading" });
    expect(p.grid!.administrations.map((a) => [a.date?.value, a.color])).toEqual([
      [BRAVO_ABLLS_DATES[0], "2563EB"],
      [BRAVO_ABLLS_DATES[1], "16A34A"],
    ]);
    // Shading cannot tell an unshaded item (0) from one not scored, so blanks count as 0 here.
    expect(mismatches(p, BRAVO_ABLLS_SECTIONS, true)).toEqual([]);
    // ...and the totals are the same (scoredItems differs: unshaded items are not scored).
    expect(points(totalsFor(p, 1))).toEqual(points(expectedTotals(0)));
    expect(points(totalsFor(p, 2))).toEqual(points(expectedTotals(1)));
    expect(p.phi.name).toBe(true);
    expect(JSON.stringify(p)).not.toContain("Testchild");
  });

  it("PDF: the printed numbers from the text layer, with page locations", async () => {
    const p = await extract("ablls_r_grid.pdf");
    expect(p.grid).toMatchObject({ source: "pdf", mode: "numbers" });
    expect(mismatches(p, BRAVO_ABLLS_SECTIONS)).toEqual([]);
    expect(p.grid!.administrations.map((a) => a.date?.value)).toEqual([...BRAVO_ABLLS_DATES]);
    expect(p.grid!.items[0]!.location).toMatch(/^page \d+, line \d+$/);
    expect(p.grid!.items.every((it) => it.cells.every((c) => c.flag !== "unreadable"))).toBe(true);
  });

  it("Photo: OCR reads sections A to C; anything uncertain is flagged for review, not guessed", async () => {
    const p = await extract("ablls_r_grid.png");
    expect(p.grid).toMatchObject({ source: "image", mode: "numbers" });
    // Every cell read with certainty is right; the rest are blank and flagged for the BCBA.
    const flagged = new Set(
      p.grid!.items.flatMap((it) =>
        it.cells.filter((c) => c.value === null && c.flag).map((c) => `${it.code}@${c.admin}`),
      ),
    );
    const wrong = mismatches(p, ["A", "B", "C"]).filter((m) => !flagged.has(m.split(":")[0]!));
    expect(wrong).toEqual([]);
    // All 103 items of A to C are listed: a code OCR could not find is listed blank and flagged.
    expect(p.grid!.items.map((it) => it.code)).toEqual(
      layout.sections.slice(0, 3).flatMap((x) => x.max.map((_, k) => `${x.letter}${k + 1}`)),
    );
    expect(p.grid!.stats.codes).toBeGreaterThan(80);
    expect(flagged.size).toBeLessThan(60);
    if (flagged.size) expect(p.flags.map((f) => f.code)).toContain("grid_flagged_cells");
    for (const it of p.grid!.items)
      for (const c of it.cells) {
        if (c.flag === "unreadable") expect(c.value).toBeNull();
        if (c.flag === "ocr_unsure") expect(c.confidence).not.toBe("high");
      }
    expect(p.grid!.items[0]!.location).toMatch(/^image, line \d+$/);
  }, 120_000);

  it("an area table (no item codes) still reads as area scores", async () => {
    const p = await extract("ablls_r_areas.xlsx");
    expect(p.grid).toBeUndefined();
    expect(p.scores.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- the parser, on made-up tokens

let n = 0;
const tok = (text: string, x: number, y: number, over: Partial<GridToken> = {}): GridToken => ({
  text,
  x,
  x1: x + 1,
  y,
  h: 1,
  group: "Sheet1",
  where: `cell ${++n}`,
  ...over,
});
/** Spreadsheet rows: code in column 0, administrations in 1 and 2. */
const rows = (r: [string, string, string][], start = 2) =>
  r.flatMap(([c, a, b], i) => [
    tok(c, 0, start + i),
    ...(a ? [tok(a, 1, start + i)] : []),
    ...(b ? [tok(b, 2, start + i)] : []),
  ]);
const parse = (tokens: GridToken[], source: "spreadsheet" | "pdf" | "image" = "spreadsheet") =>
  parseAbllsGrid({ layout, tokens, source, asOf: AS_OF });
const tenA: [string, string, string][] = Array.from({ length: 10 }, (_, i) => [`A${i + 1}`, "1", "2"]);

describe("ABLLS-R grid parser", () => {
  it("needs enough item codes to call a file a grid", () => {
    expect(parse(rows(tenA.slice(0, 5)))).toBeNull();
    expect(parse(rows(tenA))).not.toBeNull();
  });

  it("flags a cell that is not a score as unreadable, and never guesses its value", () => {
    const r = parse(rows([...tenA.slice(0, 9), ["A10", "1/2", "2"]]))!;
    const a10 = r.grid.items.find((i) => i.code === "A10")!;
    expect(a10.cells[0]).toMatchObject({ admin: 1, value: null, flag: "unreadable", read: "1/2" });
    expect(a10.cells[1]).toMatchObject({ value: 2, flag: null });
    expect(r.flags.find((f) => f.code === "grid_flagged_cells")?.severity).toBe("warn");
  });

  it("flags a score above the item's highest as over the maximum, not clipped", () => {
    // A1 is a two-box item (highest 2).
    const r = parse(rows([["A1", "3", "2"], ...tenA.slice(1)]))!;
    expect(r.grid.items.find((i) => i.code === "A1")!.cells[0]).toMatchObject({
      value: null,
      flag: "over_max",
      read: "3",
    });
  });

  it("names item codes that are not on the grid", () => {
    const r = parse(rows([...tenA, ["A40", "1", "1"], ["O3", "1", "1"]]))!;
    expect(r.grid.items.some((i) => i.code === "A40" || i.code === "O3")).toBe(false);
    expect(r.flags.map((f) => f.code)).toContain("grid_unknown_codes");
  });

  it("does not read a name line, even beside grid rows, and reports it", () => {
    const t = [tok("Name:", 0, 0), tok("Delta Fakeperson", 1, 0), ...rows(tenA)];
    const r = parse(t)!;
    expect(r.phi.name).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Fakeperson");
  });

  it("flags a date in the future", () => {
    const t = [tok("Date", 1, 0), tok("2027-05-01", 1, 1), ...rows(tenA)];
    const r = parse(t)!;
    expect(r.flags.map((f) => f.code)).toContain("date_in_future");
  });

  it("reads Excel fill colors as a key, and ignores white or no fill", () => {
    expect(fillKey({ patternType: "solid", fgColor: { rgb: "FF2563EB" } })).toBe("2563EB");
    expect(fillKey({ patternType: "solid", fgColor: { rgb: "FFFFFF" } })).toBeNull();
    expect(fillKey(undefined)).toBeNull();
  });

  it("a stray N/A in one section never blanks the scores of the other sections", () => {
    // One administration date; sections A and B scored in one column; B3 has an N/A beside its score.
    const one = (letter: string): [string, string, string][] =>
      Array.from({ length: 10 }, (_, i) => [`${letter}${i + 1}`, "1", ""]);
    const b = one("B");
    b[2] = ["B3", "?", "N/A"];
    const t = [tok("Date", 1, 0), tok("2026-03-02", 1, 1), ...rows(one("A")), ...rows(b, 20)];
    const r = parse(t)!;
    expect(r.grid.administrations).toHaveLength(1);
    const cell = (code: string) => r.grid.items.find((i) => i.code === code)!.cells[0]!;
    for (let i = 1; i <= 10; i++) expect(cell(`A${i}`)).toMatchObject({ value: 1, flag: null });
    expect(cell("B1")).toMatchObject({ value: 1, flag: null });
    expect(cell("B3")).toMatchObject({ value: null, flag: "not_applicable" });
    expect(r.flags.map((f) => f.code)).not.toContain("grid_columns_unclear");
  });

  it("a section with an extra column is left for hand entry on its own; the rest is read", () => {
    const one = (letter: string): [string, string, string][] =>
      Array.from({ length: 10 }, (_, i) => [`${letter}${i + 1}`, "1", ""]);
    const odd = one("C").map(([c, a]) => [c, a, "2"] as [string, string, string]);
    const r = parse([...rows(one("A")), ...rows(one("B"), 20), ...rows(odd, 40)])!;
    expect(r.grid.administrations).toHaveLength(1);
    const cells = (l: string) => r.grid.items.filter((i) => i.letter === l).map((i) => i.cells[0]!);
    expect(cells("A").every((c) => c.value === 1)).toBe(true);
    expect(cells("B").every((c) => c.value === 1)).toBe(true);
    // Two scores for one administration: blank and flagged, never guessed.
    expect(cells("C").every((c) => c.value === null && c.flag !== null)).toBe(true);
  });

  it("refuses a workbook with the grid on several sheets (one per administration), never reading one silently", () => {
    const sheet = (group: string, v: string) =>
      rows(Array.from({ length: 19 }, (_, i) => [`A${i + 1}`, v, ""] as [string, string, string])).map(
        (t) => ({ ...t, group, where: `${group}!${t.where}` }),
      );
    expect(() => parse([...sheet("First", "1"), ...sheet("Second", "2")])).toThrow(/more than one sheet/);
    // Sections split across sheets (no item on two sheets) still read as one grid.
    const split = [
      ...rows(tenA).map((t) => ({ ...t, group: "A" })),
      ...rows(tenA.map(([c, a, b]) => [c.replace("A", "B"), a, b])).map((t) => ({ ...t, group: "B" })),
    ];
    expect(parse(split)!.grid.items).toHaveLength(20);
  });

  it("never reads formulas or macros from a workbook: values only", () => {
    const tokens = sheetTokens(fixture("ablls_r_grid.csv"), "csv");
    expect(tokens.some((t) => t.text.startsWith("="))).toBe(false);
  });
});

// ---------------------------------------------------------------- goal mapping

describe("ABLLS-R and AFLS goal mapping (seed/goal_mapping.yaml)", () => {
  const m = loadGoalMapping();

  it("covers every ABLLS-R section and every AFLS module, unverified until a BCBA reviews it", () => {
    expect(m.verified).toBe(false);
    expect(m.ablls.size).toBe(layout.sections.length);
    expect([...m.afls.keys()].sort()).toEqual(
      catalogType(catalog, "afls")!
        .modules.map((x) => x.key)
        .sort(),
    );
  });

  it("maps sections by letter, AFLS areas by their own entry or their module's", () => {
    expect(goalDomainsFor(m, "ablls_r", null, "requests")).toEqual([1, 17]);
    expect(goalDomainsFor(m, "afls", "basic_living", "toileting")).toEqual([11]);
    expect(goalDomainsFor(m, "afls", "basic_living", "health")).toEqual([12]);
    expect(goalDomainsFor(m, "afls", "vocational", "anything")).toEqual([15, 14]);
    expect(goalDomainsFor(m, "vineland_3", null, "communication")).toEqual([]);
  });

  it("rejects a mapping that names a section or module that does not exist", () => {
    const doc = { version: 1, verified: false, ablls_r: { O: { domains: [1], why: "x" } }, afls: {} };
    expect(() => parseGoalMapping(doc, catalog, layout)).toThrow(/section O is not on the grid/);
    const doc2 = { version: 1, verified: false, ablls_r: {}, afls: { garden: { domains: [1], why: "x" } } };
    expect(() => parseGoalMapping(doc2, catalog, layout)).toThrow(/module "garden"/);
  });
});

// ---------------------------------------------------------------- the grid drawing

describe("ABLLS-R grid SVG", () => {
  it("draws every item's boxes, coloring each by the first administration that reached it", () => {
    const svg = renderAbllsGridSvg(
      layout,
      [
        { code: "A3", admin: 1, value: 2 },
        { code: "A3", admin: 2, value: 4 },
      ],
      [
        { admin: 1, label: "2026-03-02" },
        { admin: 2, label: "2026-10-19" },
      ],
    );
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.match(/data-code="A3" data-admin="1"/g)).toHaveLength(2);
    expect(svg.match(/data-code="A3" data-admin="2"/g)).toHaveLength(2);
    // Boxes for all 544 items: one per point.
    const boxes = layout.sections.reduce((n, s) => n + s.max.reduce((a, b) => a + b, 0), 0);
    expect(svg.match(/<rect [^>]*stroke=/g)).toHaveLength(boxes);
    expect(svg).toContain("2026-10-19");
  });
});
