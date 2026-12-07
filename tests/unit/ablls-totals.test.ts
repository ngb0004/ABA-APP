/**
 * ABLLS-R item scores → section totals and percent of the possible points. Written before the
 * code (CLAUDE.md: tests first for anything that computes a number). Uses a small layout so every
 * expected number can be checked by hand, plus the real layout's structure.
 */
import { describe, expect, it } from "vitest";
import { assessmentCatalog } from "@/lib/assessments/catalog";
import { allItemCodes, itemMax, loadAbllsLayout, parseAbllsLayout, parseItemCode } from "@/lib/ablls/layout";
import { itemScoreProblems, percentOfMax, sectionTotals } from "@/lib/ablls/totals";

const catalog = assessmentCatalog();
const layout = loadAbllsLayout();

describe("the ABLLS-R grid layout", () => {
  it("has the 25 lettered sections (no O), each tied to a catalog area", () => {
    expect(layout.sections.map((s) => s.letter).join("")).toBe("ABCDEFGHIJKLMNPQRSTUVWXYZ");
    expect(layout.sections.find((s) => s.letter === "C")?.name).toBe("Receptive Language");
    expect(layout.verified).toBe(false);
  });

  it("counts items per section as the grid numbers them", () => {
    const counts = Object.fromEntries(layout.sections.map((s) => [s.letter, s.max.length]));
    expect(counts).toMatchObject({ A: 19, B: 27, C: 57, D: 27, E: 20, H: 49, I: 9, Y: 30, Z: 28 });
    expect(allItemCodes(layout)).toHaveLength(544);
    expect(allItemCodes(layout).slice(0, 3)).toEqual(["A1", "A2", "A3"]);
  });

  it("gives each item's highest score from its boxes; possible is their sum", () => {
    expect(itemMax(layout, "A1")).toBe(2);
    expect(itemMax(layout, "A3")).toBe(4);
    expect(itemMax(layout, "C57")).toBe(4);
    expect(itemMax(layout, "C58")).toBeNull();
    expect(itemMax(layout, "O1")).toBeNull();
    const a = layout.sections[0]!;
    expect(a.possible).toBe(a.max.reduce((x, y) => x + y, 0));
    expect(a.possible).toBe(52);
  });

  it("refuses a layout that does not match the catalog", () => {
    const doc = {
      version: 1,
      verified: false,
      source: "test",
      groups: [{ key: "g", name: "G" }],
      sections: [{ letter: "A", area: "not_an_area", group: "g", max: "24" }],
    };
    expect(() => parseAbllsLayout(doc, catalog)).toThrow(/not an ABLLS-R area/);
    expect(() =>
      parseAbllsLayout(
        { ...doc, sections: [{ letter: "A", area: "cooperation", group: "g", max: "2x" }] },
        catalog,
      ),
    ).toThrow(/one digit/);
  });

  it("reads item codes, tolerating case and a space or dash", () => {
    expect(parseItemCode("C57")).toEqual({ code: "C57", letter: "C", item: 57 });
    expect(parseItemCode("c 7")?.code).toBe("C7");
    expect(parseItemCode("H-12")?.code).toBe("H12");
    expect(parseItemCode("C0")).toBeNull();
    expect(parseItemCode("CC57")).toBeNull();
    expect(parseItemCode("57")).toBeNull();
  });
});

describe("percentOfMax", () => {
  it("is a whole percent, rounded half up", () => {
    expect(percentOfMax(0, 52)).toBe(0);
    expect(percentOfMax(52, 52)).toBe(100);
    expect(percentOfMax(13, 52)).toBe(25);
    expect(percentOfMax(1, 3)).toBe(33);
    expect(percentOfMax(2, 3)).toBe(67);
    expect(percentOfMax(1, 8)).toBe(13); // 12.5 rounds up
  });

  it("refuses an impossible pair", () => {
    expect(() => percentOfMax(1, 0)).toThrow();
    expect(() => percentOfMax(-1, 4)).toThrow();
    expect(() => percentOfMax(5, 4)).toThrow();
  });
});

describe("sectionTotals", () => {
  // A: 2,2,4,2,4,4,… (possible 52); B: 4,4,4,2,4,… (possible 96).
  it("sums each scored section's items against the whole section's possible points", () => {
    const t = sectionTotals(layout, [
      { code: "A1", value: 2 },
      { code: "A2", value: 1 },
      { code: "A3", value: 4 },
      { code: "B1", value: 3 },
      { code: "B4", value: 0 },
    ]);
    expect(t.sections).toEqual([
      expect.objectContaining({
        letter: "A",
        area: "cooperation",
        value: 7,
        possible: 52,
        scoredItems: 3,
        items: 19,
        percent: 13,
      }),
      expect.objectContaining({
        letter: "B",
        area: "visual_performance",
        value: 3,
        possible: 96,
        scoredItems: 2,
        items: 27,
        percent: 3,
      }),
    ]);
    expect(t.total).toEqual({ value: 10, possible: 148, percent: 7, sections: 2 });
  });

  it("leaves out sections with no scored item, so an untested section never reads as zero", () => {
    const t = sectionTotals(layout, [{ code: "X3", value: 0 }]);
    expect(t.sections.map((s) => s.letter)).toEqual(["X"]);
    expect(t.sections[0]).toMatchObject({ value: 0, possible: 40, percent: 0 });
    expect(sectionTotals(layout, []).total).toEqual({ value: 0, possible: 0, percent: null, sections: 0 });
  });

  it("orders sections by grid letter, whatever the input order", () => {
    const t = sectionTotals(layout, [
      { code: "Z1", value: 1 },
      { code: "C2", value: 2 },
      { code: "A1", value: 1 },
    ]);
    expect(t.sections.map((s) => s.letter)).toEqual(["A", "C", "Z"]);
  });

  it("scores a full section at 100 percent", () => {
    const a = layout.sections[0]!;
    const t = sectionTotals(
      layout,
      a.max.map((m, i) => ({ code: `A${i + 1}`, value: m })),
    );
    expect(t.sections[0]).toMatchObject({ value: 52, possible: 52, percent: 100, scoredItems: 19 });
  });

  it("refuses unknown codes, repeats, and scores above an item's boxes, never clamping", () => {
    expect(itemScoreProblems(layout, [{ code: "C58", value: 1 }])).toEqual(["C58 is not an ABLLS-R item"]);
    expect(itemScoreProblems(layout, [{ code: "A1", value: 3 }])).toEqual([
      "A1: 3 is more than its highest score, 2",
    ]);
    expect(itemScoreProblems(layout, [{ code: "A1", value: 1.5 }])).toEqual(["A1: scores are whole numbers"]);
    expect(itemScoreProblems(layout, [{ code: "A1", value: -1 }])).toEqual(["A1: scores are whole numbers"]);
    expect(
      itemScoreProblems(layout, [
        { code: "A1", value: 1 },
        { code: "a1", value: 1 },
      ]),
    ).toEqual(["A1 is listed twice"]);
    expect(() => sectionTotals(layout, [{ code: "A1", value: 3 }])).toThrow(/more than its highest score/);
  });
});
