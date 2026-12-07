/**
 * ABLLS-R skills grid import, end to end in the services: upload a fictional sample grid for Bravo
 * Testchild (fixtures/assessments/ablls_r_grid.*), review, and confirm one administration as a
 * confirmed assessment with item scores and computed section totals. Org isolation (RLS) covers
 * the new item score table.
 */
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { withOrg } from "@/lib/db";
import { listAssessments } from "@/lib/services/assessments";
import {
  assessmentImportReview,
  confirmAssessmentImport,
  uploadAssessmentImport,
} from "@/lib/services/assessment-imports";
import { abllsLayout } from "@/lib/ablls/layout";
import { sectionTotals } from "@/lib/ablls/totals";
import { AssessmentValidationError } from "@/lib/assessments/validate";
import { BRAVO_ABLLS_DATES, bravoAbllsScores } from "../../seed/synthetic/ablls-sample";
import { AS_OF, dataset } from "../helpers/synthetic-eval";
import { clientId, ctxAs } from "../helpers/ctx";

const bcba = ctxAs("BCBA");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const };
const BRAVO = clientId("client2");
const layout = abllsLayout();
const expected = bravoAbllsScores(layout);

const made: string[] = [];
afterAll(async () => {
  await withOrg(bcba, async (tx) => {
    const ids = (
      await tx.assessment.findMany({ where: { importId: { in: made } }, select: { id: true } })
    ).map((a) => a.id);
    await tx.assessmentItemScore.deleteMany({ where: { assessmentId: { in: ids } } });
    await tx.assessmentScore.deleteMany({ where: { assessmentId: { in: ids } } });
    await tx.assessment.deleteMany({ where: { id: { in: ids } } });
    await tx.assessmentImport.deleteMany({ where: { id: { in: made } } });
  });
});

async function upload(file: string) {
  const r = await uploadAssessmentImport(
    bcba,
    BRAVO,
    { filename: file, data: readFileSync(`fixtures/assessments/${file}`), typeKey: "ablls_r", module: null },
    AS_OF,
  );
  made.push(r.importId);
  return r;
}

/** What the review screen sends for one administration after the BCBA checks every section. */
function adminBody(
  grid: NonNullable<Awaited<ReturnType<typeof assessmentImportReview>>["proposal"]["grid"]>,
  admin: number,
) {
  const items = grid.items.map((it) => ({
    code: it.code,
    value: it.cells.find((c) => c.admin === admin)?.value ?? null,
  }));
  return {
    admin,
    include: true,
    administeredOn: grid.administrations.find((a) => a.admin === admin)!.date!.value,
    administeredBy: "AS",
    items,
    checkedSections: [...new Set(items.filter((i) => i.value !== null).map((i) => i.code[0]!))],
    leftBlank: [],
  };
}

describe("ABLLS-R grid import", () => {
  it("proposes item scores per administration and names the administration already recorded", async () => {
    const up = await upload("ablls_r_grid.csv");
    const review = await assessmentImportReview(bcba, up.importId);
    expect(review.proposal.scores).toEqual([]);
    expect(review.proposal.grid?.administrations).toHaveLength(2);
    expect(review.import.phiDetected).toBe(true);
    // The seed holds Bravo's first administration; the review says so.
    expect(review.recorded).toContain(BRAVO_ABLLS_DATES[0]);
    // Only codes, numbers, and locations are stored: never the file's name or birth date.
    expect(JSON.stringify(review.import.parsed)).not.toMatch(/Testchild|01\/01\/2020/);
  });

  it("blocks confirming until PHI is stripped, every scored section is checked, and the scores are valid", async () => {
    const up = await upload("ablls_r_grid.csv");
    const { proposal } = await assessmentImportReview(bcba, up.importId);
    const grid = proposal.grid!;
    const first = { ...adminBody(grid, 1), include: false };
    const second = adminBody(grid, 2);
    await expect(
      confirmAssessmentImport(
        bcba,
        up.importId,
        { stripPhi: false, administrations: [first, second] },
        AS_OF,
      ),
    ).rejects.toThrow(/name, date of birth, or ID/);

    const unchecked = { ...second, checkedSections: second.checkedSections.filter((s) => s !== "B") };
    const err = await confirmAssessmentImport(
      bcba,
      up.importId,
      { stripPhi: true, administrations: [first, unchecked] },
      AS_OF,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssessmentValidationError);
    expect((err as AssessmentValidationError).issues).toContain(
      "Administration 2: check section B against the file",
    );

    const tooHigh = { ...second, items: second.items.map((i) => (i.code === "A1" ? { ...i, value: 3 } : i)) };
    const err2 = (await confirmAssessmentImport(
      bcba,
      up.importId,
      { stripPhi: true, administrations: [first, tooHigh] },
      AS_OF,
    ).catch((e: unknown) => e)) as AssessmentValidationError;
    expect(err2.issues).toContain("Administration 2: A1: 3 is more than its highest score, 2");

    // Nothing was created by the refused attempts.
    expect((await assessmentImportReview(bcba, up.importId)).import.status).toBe("pending");
  });

  it("confirms the kept administration: item scores with provenance, section totals computed in code", async () => {
    const up = await upload("ablls_r_grid.csv");
    const { proposal } = await assessmentImportReview(bcba, up.importId);
    const grid = proposal.grid!;
    const res = await confirmAssessmentImport(
      bcba,
      up.importId,
      { stripPhi: true, administrations: [{ ...adminBody(grid, 1), include: false }, adminBody(grid, 2)] },
      AS_OF,
    );
    expect("assessmentIds" in res && res.assessmentIds).toHaveLength(1);
    expect(res.clientId).toBe(BRAVO);

    const want = sectionTotals(
      layout,
      expected.map((e) => ({ code: e.code, value: e.scores[1] })),
    );
    await withOrg(bcba, async (tx) => {
      const a = await tx.assessment.findUniqueOrThrow({
        where: { id: res.assessmentId },
        include: { scores: true, itemScores: true },
      });
      expect(a).toMatchObject({ status: "confirmed", source: "import", importPart: 2, typeKey: "ablls_r" });
      expect(a.administeredOn.toISOString().slice(0, 10)).toBe(BRAVO_ABLLS_DATES[1]);
      // Every item of the scored sections, as written in the file.
      expect(a.itemScores).toHaveLength(expected.length);
      const a1 = a.itemScores.find((i) => i.itemCode === "A1")!;
      expect(a1).toMatchObject({ section: "A", itemNumber: 1, possible: 2 });
      expect(a1.provenance).toMatchObject({ importId: up.importId, administration: 2, edited: false });
      // Section totals = area scores, from the item scores.
      const byArea = Object.fromEntries(a.scores.map((s) => [s.scaleKey, [s.value, s.possible]]));
      expect(byArea).toEqual(Object.fromEntries(want.sections.map((s) => [s.area, [s.value, s.possible]])));
      const audits = await tx.auditEvent.findMany({
        where: { entityId: up.importId, action: "assessment_import:confirm" },
      });
      expect(audits).toHaveLength(1);
      expect(audits[0]!.meta).toMatchObject({ grid: true, administrations: [2], leftOut: [1] });
    });

    // The assessments page has the grid's data: both administrations (seeded first, imported second).
    const list = await listAssessments(bcba, BRAVO);
    expect(list.abllsGrid?.admins.map((x) => x.date)).toEqual([...BRAVO_ABLLS_DATES]);

    // Confirming twice is refused.
    await expect(
      confirmAssessmentImport(
        bcba,
        up.importId,
        { stripPhi: true, administrations: [adminBody(grid, 2)] },
        AS_OF,
      ),
    ).rejects.toThrow(/already reviewed/);
  });

  it("isolates item scores by org (row-level security)", async () => {
    const mine = await withOrg(bcba, (tx) => tx.assessmentItemScore.count());
    expect(mine).toBeGreaterThan(0);
    const theirs = await withOrg(otherBcba, (tx) =>
      tx.assessmentItemScore.count({ where: { orgId: bcba.orgId } }),
    );
    expect(theirs).toBe(0);
  });

  it("an unreadable cell must be entered or left blank before confirming", async () => {
    const up = await upload("ablls_r_grid.png");
    const { proposal } = await assessmentImportReview(bcba, up.importId);
    const grid = proposal.grid!;
    const open = grid.items.filter((it) => it.cells.some((c) => c.admin === 2 && c.value === null && c.flag));
    expect(open.length).toBeGreaterThan(0);
    const body = { ...adminBody(grid, 2), administeredOn: BRAVO_ABLLS_DATES[1] };
    const err = (await confirmAssessmentImport(
      bcba,
      up.importId,
      { stripPhi: true, administrations: [body] },
      AS_OF,
    ).catch((e: unknown) => e)) as AssessmentValidationError;
    expect(err.issues.some((m) => /unreadable scores? to enter or leave blank/.test(m))).toBe(true);
  }, 120_000);
});
