/**
 * VB-MAPP import workflow: upload → parse (data only, never macros) → review
 * screen with flags → BCBA confirms (reviewer and time recorded) → stored
 * administrations with carry-forward of previously mastered milestones.
 */
import { assertClientAccess, assertClientIdAccess } from "../access/clients";
import type { Prisma } from "@prisma/client";
import { audit, sha256 } from "../audit";
import { withOrg, type OrgCtx, type Tx } from "../db";
import { assertDemoUploadAllowed } from "../demo";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";
import { requireGroup } from "../sensitivity";
import { neutralUploadName } from "../upload-names";
import { practiceToday } from "../clock";
import { orgTimeZone } from "../server/as-of";
import { carryForward, totalsFromScores, type GridScore } from "../vbmapp/carry-forward";
import { parseVbmappWorkbook, type ParsedWorkbook } from "../vbmapp/parse";
import {
  adminConflicts,
  chronologyProblem,
  placeAdministrations,
  replaceSummary,
  type AdminChoice,
  type ExistingAdmin,
} from "../vbmapp/admin-plan";
import { toDay } from "../dates";
import { assertClientActive, precheckClientActive } from "./client-status";

export async function uploadVbmapp(ctx: OrgCtx, clientId: string, filename: string, data: Buffer) {
  requirePermission(ctx, "vbmapp:import");
  if (!/\.(xlsm|xlsx)$/i.test(filename)) throw new HttpError(400, "Upload a .xlsm or .xlsx VB-MAPP workbook");
  assertDemoUploadAllowed(data);
  // Refuse an inactive client before parsing the workbook, so a parse error never hides the refusal.
  await precheckClientActive(ctx, clientId);
  let parsed: ParsedWorkbook;
  try {
    parsed = parseVbmappWorkbook(data);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    await assertClientActive(tx, clientId);
    await tx.client.findUniqueOrThrow({ where: { id: clientId } });
    const imp = await tx.vbmappImport.create({
      data: {
        orgId: ctx.orgId,
        clientId,
        // Never the uploaded name: it can hold the child's name or DOB.
        filename: neutralUploadName(
          "VB-MAPP workbook",
          filename,
          practiceToday(await orgTimeZone(tx, ctx.orgId)),
        ),
        fileSha256: sha256(data),
        // The workbook itself is not stored; neither are the name/DOB header cells.
        parsed: parsed as unknown as Prisma.InputJsonValue,
        phiDetected: parsed.phi.name || parsed.phi.dob,
      },
    });
    return { importId: imp.id, ...parsed };
  });
}

export async function importReview(ctx: OrgCtx, importId: string) {
  requirePermission(ctx, "client:read");
  // Parsed scores are clinical (src/lib/sensitivity.ts).
  requireGroup(ctx.role, "clinical");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "VbmappImport", importId);
    const imp = await tx.vbmappImport.findUniqueOrThrow({ where: { id: importId } });
    const prior = await tx.vbmappAdministration.findMany({
      where: { clientId: imp.clientId, verified: true },
      include: { scores: true },
      orderBy: { adminNumber: "asc" },
    });
    const parsed = imp.parsed as unknown as ParsedWorkbook;
    const preview = parsed.administrations.map((a) => {
      const earlier = prior.filter((p) => p.adminNumber < a.adminNumber || p.importId !== imp.id);
      const merged = carryForward(
        earlier.filter((p) => p.adminNumber < a.adminNumber).map((p) => p.scores.map(toGrid)),
        a.scores,
      );
      return { ...a, merged, mergedTotals: totalsFromScores(merged) };
    });
    const existing = await existingAdmins(tx, imp.clientId);
    const conflicts = adminConflicts(incomingOf(parsed), existing).map((c) => ({
      ...c,
      replaceSummary: replaceSummary(c),
    }));
    return { import: imp, parsed, preview, prior, conflicts };
  });
}

const toGrid = (s: {
  level: number;
  domain: string;
  milestone: number;
  score: number;
  firstAdmin: number;
  carriedForward?: boolean;
}): GridScore => ({
  level: s.level,
  domain: s.domain,
  milestone: s.milestone,
  score: s.score as 0.5 | 1,
  firstAdmin: s.firstAdmin,
  carriedForward: s.carriedForward,
});

/** The client's stored administrations, as the overwrite guard sees them. */
async function existingAdmins(tx: Tx, clientId: string): Promise<ExistingAdmin[]> {
  const rows = await tx.vbmappAdministration.findMany({
    where: { clientId },
    select: { id: true, adminNumber: true, testDate: true, totals: true, verified: true },
    orderBy: { adminNumber: "asc" },
  });
  return rows.map((r) => {
    const total = (r.totals as { total?: unknown } | null)?.total;
    return {
      id: r.id,
      adminNumber: r.adminNumber,
      testDate: r.testDate ? toDay(r.testDate) : null,
      total: typeof total === "number" ? total : null,
      verified: r.verified,
    };
  });
}

const incomingOf = (parsed: ParsedWorkbook) =>
  parsed.administrations.map((a) => ({
    adminNumber: a.adminNumber,
    testDate: a.testDate,
    total: a.totals.total,
  }));

export const ADMINISTRATION_IN_USE =
  "This administration's verified scores are already in an approved section or an exported plan, so a re-import cannot replace them. Reopen the sections that cite it first, or import it under the next administration number.";

/**
 * A verified administration is replaced only while nothing approved depends on it: no exported
 * (finalized) plan for the client, and no approved section citing its tokens. Otherwise its scores
 * would change under an approval without the section being reopened.
 */
async function assertAdministrationReplaceable(tx: Tx, clientId: string, adminNumber: number) {
  const finalized = await tx.plan.count({ where: { clientId, status: "finalized" } });
  if (finalized) throw new HttpError(409, ADMINISTRATION_IN_USE);
  const approved = await tx.planSection.findMany({
    where: { plan: { clientId }, state: "approved" },
    select: { content: true },
  });
  const cites = new RegExp(`\\{\\{\\s*(?:vbmapp|score)\\.[\\w.:-]*admin${adminNumber}(?![0-9])`);
  if (approved.some((s) => cites.test(s.content))) throw new HttpError(409, ADMINISTRATION_IN_USE);
}

export async function confirmImport(
  ctx: OrgCtx,
  importId: string,
  opts: { stripPhi: boolean; choices?: Record<string, AdminChoice> },
) {
  requirePermission(ctx, "vbmapp:confirm");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "VbmappImport", importId);
    const imp = await tx.vbmappImport.findUniqueOrThrow({ where: { id: importId } });
    if (imp.status !== "pending") throw new HttpError(409, "Import already reviewed");
    await assertClientActive(tx, imp.clientId);
    if (imp.phiDetected && !opts.stripPhi)
      throw new HttpError(
        422,
        "The workbook contains a name or date of birth. Confirm stripping it to import.",
      );
    const parsed = imp.parsed as unknown as ParsedWorkbook;
    // Never overwrite silently: an administration number already in use needs the BCBA's choice.
    const existing = await existingAdmins(tx, imp.clientId);
    const plan = placeAdministrations(incomingOf(parsed), existing, opts.choices ?? {});
    if (!plan.ok)
      throw new HttpError(
        409,
        "This client already has an administration with the same number. Choose whether to replace it, keep the one on file, or import as a new administration.",
        plan.missing.map((c) => replaceSummary(c)),
        { conflicts: plan.missing.map((c) => c.adminNumber) },
      );
    // A new number is the latest test: never for one dated before (or without a date beside) one on file.
    const notNew = adminConflicts(incomingOf(parsed), existing).filter(
      (c) => opts.choices?.[String(c.adminNumber)] === "new" && !c.newAllowed,
    );
    if (notNew.length)
      throw new HttpError(
        409,
        `The workbook's administration ${notNew[0]!.adminNumber} is not dated after every administration on file, so it cannot be added as the newest one. Keep the one on file, or replace it.`,
      );
    const order = chronologyProblem(incomingOf(parsed), existing, plan.placements);
    if (order) throw new HttpError(409, order);
    const numberOf = new Map(plan.placements.map((p) => [p.from, p.to]));
    const created: string[] = [];
    const replaced: { adminNumber: number; testDate: string | null; total: number | null }[] = [];
    for (const placement of plan.placements) {
      // Kept on file: nothing saved (the workbook's carried-forward scores point at it by number).
      if (placement.skip) continue;
      const a = parsed.administrations.find((x) => x.adminNumber === placement.from)!;
      const target = placement.to;
      if (placement.replaces) {
        const same = existing.filter((e) => e.adminNumber === target);
        if (same.some((e) => e.verified)) await assertAdministrationReplaceable(tx, imp.clientId, target);
        for (const e of same) {
          await tx.milestoneScore.deleteMany({ where: { administrationId: e.id } });
          await tx.vbmappAdministration.delete({ where: { id: e.id } });
          replaced.push({ adminNumber: e.adminNumber, testDate: e.testDate, total: e.total });
        }
      }
      // Carry forward from earlier administrations only: never from one tested after this one.
      const prior = (
        await tx.vbmappAdministration.findMany({
          where: { clientId: imp.clientId, verified: true, adminNumber: { lt: target } },
          include: { scores: true },
        })
      ).filter((p) => !a.testDate || !p.testDate || toDay(p.testDate) <= a.testDate);
      const merged = carryForward(
        prior.map((p) => p.scores.map(toGrid)),
        // The workbook's own numbering follows its administrations to where they are saved.
        a.scores.map((s) => ({ ...s, firstAdmin: numberOf.get(s.firstAdmin) ?? s.firstAdmin })),
      );
      const adm = await tx.vbmappAdministration.create({
        data: {
          orgId: ctx.orgId,
          clientId: imp.clientId,
          importId: imp.id,
          adminNumber: target,
          testDate: a.testDate ? new Date(`${a.testDate}T00:00:00Z`) : null,
          testerInitials: a.testerInitials,
          totals: totalsFromScores(merged) as Prisma.InputJsonValue,
          flags: parsed.flags.filter(
            (f) => f.admin === undefined || f.admin === a.adminNumber,
          ) as unknown as Prisma.InputJsonValue,
          verified: true,
          reviewerId: ctx.userId,
          reviewedAt: new Date(),
        },
      });
      await tx.milestoneScore.createMany({
        data: merged.map((s) => ({
          orgId: ctx.orgId,
          administrationId: adm.id,
          level: s.level,
          domain: s.domain,
          milestone: s.milestone,
          score: s.score,
          firstAdmin: s.firstAdmin,
          carriedForward: !!s.carriedForward,
        })),
      });
      created.push(adm.id);
    }
    await tx.vbmappImport.update({
      where: { id: importId },
      data: {
        status: "confirmed",
        reviewerId: ctx.userId,
        reviewedAt: new Date(),
        phiStripped: imp.phiDetected,
      },
    });
    const placements = plan.placements.map((p) => ({
      from: p.from,
      to: p.to,
      replaced: !!p.replaces,
      ...(p.skip ? { kept: true } : {}),
    }));
    await audit(tx, {
      action: "vbmapp:confirm",
      entityType: "VbmappImport",
      entityId: importId,
      // Numbers, dates and totals of the scores only (no name or birth date is ever stored).
      meta: { administrations: created.length, flags: parsed.flags.map((f) => f.code), placements, replaced },
    });
    return { administrations: created, placements };
  });
}

export async function discardImport(ctx: OrgCtx, importId: string) {
  requirePermission(ctx, "vbmapp:import");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "VbmappImport", importId);
    // Only a pending import can be discarded: a confirmed one's administrations are in use.
    const claimed = await tx.vbmappImport.updateMany({
      where: { id: importId, status: "pending" },
      data: { status: "discarded", reviewerId: ctx.userId, reviewedAt: new Date() },
    });
    if (claimed.count !== 1) {
      const exists = await tx.vbmappImport.findUnique({ where: { id: importId }, select: { id: true } });
      throw exists ? new HttpError(409, "This import was already reviewed") : new HttpError(404, "Not found");
    }
    await audit(tx, { action: "vbmapp:discard", entityType: "VbmappImport", entityId: importId });
  });
}
