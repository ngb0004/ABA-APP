import { describe, expect, it } from "vitest";
import {
  adminConflicts,
  chronologyProblem,
  placeAdministrations,
  replaceSummary,
} from "@/lib/vbmapp/admin-plan";

const existing = [
  { id: "a1", adminNumber: 1, testDate: "2026-10-31", total: 6.5, verified: true },
  { id: "a2", adminNumber: 2, testDate: "2026-11-30", total: 9, verified: true },
];

describe("VB-MAPP administration placement", () => {
  it("defaults to replace only when the dates match, to keeping the one on file for an older test, else new", () => {
    const c = adminConflicts(
      [
        { adminNumber: 1, testDate: "2026-10-31", total: 6.5 },
        { adminNumber: 2, testDate: "2026-06-01", total: 4 },
        { adminNumber: 3, testDate: "2026-12-01", total: 12 },
      ],
      existing,
    );
    expect(c.map((x) => [x.adminNumber, x.sameDate, x.defaultChoice, x.newNumber, x.newAllowed])).toEqual([
      [1, true, "replace", 4, false],
      [2, false, "skip", 5, false],
    ]);
    const [later] = adminConflicts([{ adminNumber: 2, testDate: "2027-01-15", total: 14 }], existing);
    expect(later).toMatchObject({ defaultChoice: "new", newAllowed: true, newNumber: 3 });
    expect(replaceSummary(c[1]!)).toBe(
      "Administration 2 (2026-11-30, total 9) will be replaced by the workbook's administration 2 (2026-06-01, total 4).",
    );
  });

  it("an administration with no test date never counts as the same test", () => {
    const [c] = adminConflicts(
      [{ adminNumber: 1, testDate: null, total: 3 }],
      [{ ...existing[0]!, testDate: null }],
    );
    expect(c).toMatchObject({ sameDate: false, defaultChoice: "new", newAllowed: true });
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

  it("keeps a cumulative workbook's earlier test on file and points its carried-forward scores at it", () => {
    // Reauth: the workbook has administrations 1 (already on file, same date) and 2 (new).
    const incoming = [
      { adminNumber: 1, testDate: "2026-10-31", total: 6.5 },
      { adminNumber: 2, testDate: "2027-03-01", total: 11 },
    ];
    const r = placeAdministrations(incoming, [existing[0]!], { "1": "skip" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.placements).toEqual([
      { from: 1, to: 1, replaces: null, skip: true },
      { from: 2, to: 2, replaces: null },
    ]);
    expect(chronologyProblem(incoming, [existing[0]!], r.placements)).toBeNull();
  });

  it("refuses a placement that numbers an older test after a newer one", () => {
    // Workbook administration 2 (no clash) is older than administration 1 on file.
    const incoming = [
      { adminNumber: 1, testDate: "2026-10-31", total: 6.5 },
      { adminNumber: 2, testDate: "2026-09-01", total: 5 },
    ];
    const r = placeAdministrations(incoming, [existing[0]!], { "1": "skip" });
    if (!r.ok) throw new Error("expected placements");
    expect(chronologyProblem(incoming, [existing[0]!], r.placements)).toMatch(
      /the workbook's administration 2 \(2026-09-01\) would be numbered 2, after administration 1 on file \(2026-10-31\)/,
    );
    // An older test imported as new is caught the same way.
    const older = [{ adminNumber: 1, testDate: "2026-08-01", total: 3 }];
    const n = placeAdministrations(older, existing, { "1": "new" });
    if (!n.ok) throw new Error("expected placements");
    expect(chronologyProblem(older, existing, n.placements)).not.toBeNull();
  });
});
