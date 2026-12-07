import { describe, expect, it } from "vitest";
import { adminConflicts, placeAdministrations, replaceSummary } from "@/lib/vbmapp/admin-plan";

const existing = [
  { id: "a1", adminNumber: 1, testDate: "2026-10-31", total: 6.5, verified: true },
  { id: "a2", adminNumber: 2, testDate: "2026-11-30", total: 9, verified: true },
];

describe("VB-MAPP administration placement", () => {
  it("defaults to a new administration when the dates differ, and to replace only when they match", () => {
    const c = adminConflicts(
      [
        { adminNumber: 1, testDate: "2026-10-31", total: 6.5 },
        { adminNumber: 2, testDate: "2026-06-01", total: 4 },
        { adminNumber: 3, testDate: "2026-12-01", total: 12 },
      ],
      existing,
    );
    expect(c.map((x) => [x.adminNumber, x.sameDate, x.defaultChoice, x.newNumber])).toEqual([
      [1, true, "replace", 4],
      [2, false, "new", 5],
    ]);
    expect(replaceSummary(c[1]!)).toBe(
      "Administration 2 (2026-11-30, total 9) will be replaced by the workbook's administration 2 (2026-06-01, total 4).",
    );
  });

  it("an administration with no test date never counts as the same test", () => {
    const [c] = adminConflicts(
      [{ adminNumber: 1, testDate: null, total: 3 }],
      [{ ...existing[0]!, testDate: null }],
    );
    expect(c).toMatchObject({ sameDate: false, defaultChoice: "new" });
  });

  it("refuses to guess: every clash needs a choice", () => {
    const r = placeAdministrations([{ adminNumber: 1, testDate: "2026-08-01", total: 3 }], existing, {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing.map((m) => m.adminNumber)).toEqual([1]);
  });

  it("places new administrations after every number in use, and replaces only what was chosen", () => {
    const r = placeAdministrations(
      [
        { adminNumber: 1, testDate: "2026-08-01", total: 3 },
        { adminNumber: 2, testDate: "2026-11-30", total: 9 },
        { adminNumber: 3, testDate: "2026-12-01", total: 10 },
      ],
      existing,
      { "1": "new", "2": "replace" },
    );
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.placements.map((p) => [p.from, p.to, p.replaces?.id ?? null])).toEqual([
        [1, 4, null],
        [2, 2, "a2"],
        [3, 3, null],
      ]);
  });
});
