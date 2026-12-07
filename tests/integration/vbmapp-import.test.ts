import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { withOrg } from "@/lib/db";
import { carryForward } from "@/lib/vbmapp/carry-forward";
import { createPlan } from "@/lib/services/plans";
import { createClient } from "@/lib/services/records";
import {
  ADMINISTRATION_IN_USE,
  confirmImport,
  discardImport,
  importReview,
  uploadVbmapp,
} from "@/lib/services/vbmapp";
import { clientId, ctxAs } from "../helpers/ctx";

const bcba = ctxAs("BCBA");
const fixture = (f: string) => readFileSync(`fixtures/vbmapp/${f}`);

describe("VB-MAPP import workflow", () => {
  it("stores the import pending review, then saves recomputed totals with the reviewer and time", async () => {
    const up = await uploadVbmapp(
      bcba,
      clientId("client1"),
      "sample_A_level2.xlsm",
      fixture("sample_A_level2.xlsm"),
    );
    expect(up.administrations[0]!.totals.total).toBe(77.5);
    const review = await importReview(bcba, up.importId);
    expect(review.import.status).toBe("pending");
    expect(JSON.stringify(review.parsed)).not.toMatch(/"H6"|"H7"/);
    await expect(confirmImport(ctxAs("RBT"), up.importId, { stripPhi: false })).rejects.toMatchObject({
      status: 403,
    });
    const res = await confirmImport(bcba, up.importId, { stripPhi: false, choices: { "1": "replace" } });
    const adm = await withOrg(bcba, (tx) =>
      tx.vbmappAdministration.findUniqueOrThrow({ where: { id: res.administrations[0]! } }),
    );
    expect((adm.totals as { total: number }).total).toBe(77.5);
    expect(adm.reviewerId).toBe(bcba.userId);
    expect(adm.reviewedAt).toBeInstanceOf(Date);
    expect((adm.flags as { code: string }[]).map((f) => f.code)).toEqual(
      expect.arrayContaining(["totals_mismatch", "bad_date"]),
    );
    await expect(confirmImport(bcba, up.importId, { stripPhi: false })).rejects.toMatchObject({
      status: 409,
    });
  });

  it("requires confirming PHI stripping when name or DOB cells are filled", async () => {
    const wb = XLSX.read(fixture("blank_template.xlsm"), { type: "buffer", cellFormula: true });
    const ws = wb.Sheets["Milestones Grid"]!;
    ws["H6"] = { t: "s", v: "Fake Testname" };
    ws["D58"] = { t: "n", v: 1 };
    ws["D59"] = { t: "n", v: 1 };
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const up = await uploadVbmapp(bcba, clientId("client1"), "with_name.xlsx", buf);
    expect(up.flags.map((f) => f.code)).toContain("phi_present");
    expect(JSON.stringify(up)).not.toContain("Fake Testname");
    await expect(confirmImport(bcba, up.importId, { stripPhi: false })).rejects.toMatchObject({
      status: 422,
    });
    await confirmImport(bcba, up.importId, { stripPhi: true, choices: { "1": "replace" } });
    const imp = await withOrg(bcba, (tx) =>
      tx.vbmappImport.findUniqueOrThrow({ where: { id: up.importId } }),
    );
    expect(imp.phiStripped).toBe(true);
    expect(JSON.stringify(imp.parsed)).not.toContain("Fake Testname");
  });

  const newClient = () =>
    createClient(bcba, {
      firstName: "Vbmapp",
      lastName: "Testcase",
      dob: "2021-04-02",
      serviceAddress: { line1: "1 Fiction Ln", city: "Example City", state: "GA", zip: "30000" },
      guardians: [{ name: "Pat Testcase", relationship: "mother", legalCustody: true, canSign: true }],
      fictional: true,
    }).then((c) => c.id);

  it("a confirmed import cannot be discarded", async () => {
    const cid = await newClient();
    const up = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
    await confirmImport(bcba, up.importId, { stripPhi: true });
    await expect(discardImport(bcba, up.importId)).rejects.toMatchObject({ status: 409 });
    const pending = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
    await discardImport(bcba, pending.importId);
    await expect(discardImport(bcba, pending.importId)).rejects.toMatchObject({ status: 409 });
  });

  it("does not replace a verified administration once an exported plan depends on it", async () => {
    const cid = await newClient();
    const first = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
    await confirmImport(bcba, first.importId, { stripPhi: true });
    const plan = await createPlan(bcba, cid, "reauth");
    await withOrg(bcba, (tx) => tx.plan.update({ where: { id: plan.id }, data: { status: "finalized" } }));
    try {
      const again = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
      await expect(
        confirmImport(bcba, again.importId, { stripPhi: true, choices: { "1": "replace" } }),
      ).rejects.toMatchObject({
        status: 409,
        message: ADMINISTRATION_IN_USE,
      });
      // The scores the plan used are still there.
      const kept = await withOrg(bcba, (tx) =>
        tx.vbmappAdministration.findMany({ where: { importId: first.importId } }),
      );
      expect(kept.length).toBeGreaterThan(0);
    } finally {
      await withOrg(bcba, (tx) => tx.plan.update({ where: { id: plan.id }, data: { status: "draft" } }));
    }
  });

  /** Sample G with its first test date moved earlier (an older copy of the workbook). */
  const olderSampleG = () => {
    const wb = XLSX.read(fixture("sample_G_level1.xlsm"), { type: "buffer", cellFormula: true });
    const ws = wb.Sheets["Milestones Grid"]!;
    ws["AT6"] = { t: "n", v: 46326 - 61 }; // 2026-08-31
    delete ws["X52"]; // one Play milestone not yet scored back then
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };
  const adminsOf = (cid: string) =>
    withOrg(bcba, (tx) =>
      tx.vbmappAdministration.findMany({ where: { clientId: cid }, orderBy: { adminNumber: "asc" } }),
    );

  it("never replaces an administration with the same number without an explicit choice", async () => {
    const cid = await newClient();
    const first = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
    await confirmImport(bcba, first.importId, { stripPhi: true });
    const older = await uploadVbmapp(bcba, cid, "older.xlsx", olderSampleG());

    // The review names what would be replaced, and defaults to keeping the one on file: the
    // workbook's test is older, so it can't be added as the newest administration.
    const review = await importReview(bcba, older.importId);
    expect(review.conflicts).toHaveLength(1);
    expect(review.conflicts[0]).toMatchObject({
      adminNumber: 1,
      existing: { testDate: "2026-10-31", total: 6.5 },
      incoming: { testDate: "2026-08-31", total: 6 },
      sameDate: false,
      defaultChoice: "skip",
      newNumber: 2,
      newAllowed: false,
    });
    expect(review.conflicts[0]!.replaceSummary).toBe(
      "Administration 1 (2026-10-31, total 6.5) will be replaced by the workbook's administration 1 (2026-08-31, total 6).",
    );

    // No choice: refused, naming the dates and totals; nothing changes.
    const err = await confirmImport(bcba, older.importId, { stripPhi: true }).catch((e) => e);
    expect(err).toMatchObject({ status: 409, data: { conflicts: [1] } });
    expect(err.issues).toEqual([review.conflicts[0]!.replaceSummary]);
    expect((await adminsOf(cid)).map((a) => a.adminNumber)).toEqual([1]);

    // An older test is never numbered above a newer one (plans read the highest number as current).
    await expect(
      confirmImport(bcba, older.importId, { stripPhi: true, choices: { "1": "new" } }),
    ).rejects.toMatchObject({ status: 409, message: /not dated after every administration on file/ });
    expect((await adminsOf(cid)).map((a) => a.adminNumber)).toEqual([1]);

    // Kept on file: nothing is saved from the workbook, and the administration on file is untouched.
    const res = await confirmImport(bcba, older.importId, { stripPhi: true, choices: { "1": "skip" } });
    expect(res.placements).toEqual([{ from: 1, to: 1, replaced: false, kept: true }]);
    const admins = await adminsOf(cid);
    expect(admins.map((a) => [a.adminNumber, (a.totals as { total: number }).total])).toEqual([[1, 6.5]]);
    expect(admins[0]!.importId).toBe(first.importId);
    const row = await withOrg(bcba, (tx) =>
      tx.auditEvent.findFirstOrThrow({ where: { action: "vbmapp:confirm", entityId: older.importId } }),
    );
    expect(row.meta).toMatchObject({
      administrations: 0,
      placements: [{ from: 1, to: 1, replaced: false, kept: true }],
      replaced: [],
    });
  });

  it("the two-administration sample replaces a same-date administration only when confirmed", async () => {
    const cid = await newClient();
    const first = await uploadVbmapp(bcba, cid, "sample_G_level1.xlsm", fixture("sample_G_level1.xlsm"));
    await confirmImport(bcba, first.importId, { stripPhi: true });
    const two = await uploadVbmapp(
      bcba,
      cid,
      "sample_G_two_admins.xlsm",
      fixture("sample_G_two_admins.xlsm"),
    );
    expect(two.administrations.map((a) => [a.adminNumber, a.testDate, a.totals.total])).toEqual([
      [1, "2026-10-31", 6.5],
      [2, "2026-11-30", 9],
    ]);
    const review = await importReview(bcba, two.importId);
    expect(review.conflicts.map((c) => [c.adminNumber, c.sameDate, c.defaultChoice])).toEqual([
      [1, true, "replace"],
    ]);
    const res = await confirmImport(bcba, two.importId, { stripPhi: true, choices: { "1": "replace" } });
    expect(res.placements).toEqual([
      { from: 1, to: 1, replaced: true },
      { from: 2, to: 2, replaced: false },
    ]);
    const admins = await adminsOf(cid);
    expect(admins.map((a) => [a.adminNumber, (a.totals as { total: number }).total, a.importId])).toEqual([
      [1, 6.5, two.importId],
      [2, 9, two.importId],
    ]);
  });

  it("rejects non-workbook uploads", async () => {
    await expect(
      uploadVbmapp(bcba, clientId("client1"), "evil.xlsm", Buffer.from("MZ not a zip")),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      uploadVbmapp(bcba, clientId("client1"), "notes.docx", fixture("blank_template.xlsm")),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("carry-forward", () => {
  it("pre-fills milestones mastered in prior administrations, keeping the earliest administration", () => {
    const prior = [
      [
        { level: 1, domain: "Mand", milestone: 1, score: 1 as const, firstAdmin: 1 },
        { level: 1, domain: "Mand", milestone: 2, score: 0.5 as const, firstAdmin: 1 },
      ],
    ];
    const next = [
      { level: 1, domain: "Mand", milestone: 2, score: 1 as const, firstAdmin: 2 },
      { level: 1, domain: "Tact", milestone: 1, score: 0.5 as const, firstAdmin: 2 },
    ];
    const out = carryForward(prior, next);
    expect(out).toEqual([
      { level: 1, domain: "Mand", milestone: 1, score: 1, firstAdmin: 1, carriedForward: true },
      { level: 1, domain: "Mand", milestone: 2, score: 1, firstAdmin: 2, carriedForward: false },
      { level: 1, domain: "Tact", milestone: 1, score: 0.5, firstAdmin: 2, carriedForward: false },
    ]);
  });
});
