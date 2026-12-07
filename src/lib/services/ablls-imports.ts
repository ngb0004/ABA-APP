/**
 * Confirming an ABLLS-R skills grid import: each administration the BCBA keeps becomes a confirmed
 * assessment with its item scores (AssessmentItemScore) and its section totals (ordinary area
 * scores, computed in code by src/lib/ablls/totals.ts, so plans cite them as tokens like any other
 * score). Nothing is accepted silently: every section with scores is ticked as checked against the
 * file, and every cell that could not be read is entered or deliberately left blank.
 */
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { audit } from "../audit";
import { abllsLayout, parseItemCode, type AbllsLayout } from "../ablls/layout";
import { itemScoreProblems, sectionTotals } from "../ablls/totals";
import type { AbllsGridProposal, GridCell } from "../ablls/grid-parse";
import type { Catalog } from "../assessments/catalog";
import type { Proposal } from "../assessments/extract";
import { AssessmentValidationError, validateAssessment } from "../assessments/validate";
import type { OrgCtx, Tx } from "../db";
import { dayToDate } from "../dates";
import { asOfToday } from "../server/as-of";
import { HttpError } from "../log";
import { afterAssessmentConfirmed } from "./plans";

const Admin = z.object({
  admin: z.number().int().min(1).max(20),
  include: z.boolean(),
  administeredOn: z.string().max(10).default(""),
  administeredBy: z.string().max(24).default(""),
  notes: z.string().max(1000).nullish(),
  items: z
    .array(z.object({ code: z.string().max(4), value: z.number().nullable() }))
    .max(600)
    .default([]),
  /** Section letters the BCBA ticked as checked against the file. */
  checkedSections: z
    .array(z.string().regex(/^[A-Z]$/))
    .max(26)
    .default([]),
  /** Flagged item codes the BCBA decided to leave blank (not scored). */
  leftBlank: z.array(z.string().max(4)).max(600).default([]),
});
export const ConfirmGridSchema = z.object({
  stripPhi: z.boolean().default(false),
  administrations: z.array(Admin).min(1).max(20),
});

/** Cells flagged and proposed blank: each must be entered or deliberately left blank. */
export function blankFlagged(grid: AbllsGridProposal, admin: number): { code: string; cell: GridCell }[] {
  return grid.items.flatMap((i) => {
    const cell = i.cells.find((c) => c.admin === admin);
    return cell && cell.value === null && cell.flag && cell.flag !== "not_applicable"
      ? [{ code: i.code, cell }]
      : [];
  });
}

/** Problems with one administration's review, worded for the BCBA (prefixed by its number). */
export function gridAdminProblems(
  layout: AbllsLayout,
  grid: AbllsGridProposal,
  a: z.infer<typeof Admin>,
): string[] {
  const p = `Administration ${a.admin}`;
  const scored = a.items.filter((i) => i.value !== null) as { code: string; value: number }[];
  const out = itemScoreProblems(layout, scored).map((m) => `${p}: ${m}`);
  if (!scored.length) out.push(`${p}: enter at least one item score, or leave this administration out`);
  const sections = new Set(scored.map((i) => parseItemCode(i.code)?.letter).filter(Boolean) as string[]);
  const unchecked = [...sections].filter((s) => !a.checkedSections.includes(s)).sort();
  if (unchecked.length)
    out.push(
      `${p}: check section${unchecked.length === 1 ? "" : "s"} ${unchecked.join(", ")} against the file`,
    );
  const entered = new Set(scored.map((i) => parseItemCode(i.code)?.code));
  const open = blankFlagged(grid, a.admin)
    .map((f) => f.code)
    .filter((c) => !entered.has(c) && !a.leftBlank.includes(c));
  if (open.length)
    out.push(
      `${p}: ${open.length} unreadable score${open.length === 1 ? "" : "s"} to enter or leave blank (${open.slice(0, 8).join(", ")}${open.length > 8 ? ", …" : ""})`,
    );
  return out;
}

export async function confirmGridImport(
  tx: Tx,
  ctx: OrgCtx,
  imp: {
    id: string;
    clientId: string;
    typeKey: string;
    format: string;
    phiDetected: boolean;
    parsed: unknown;
  },
  input: unknown,
  asOf: string = asOfToday(),
  catalog: Catalog,
  layout: AbllsLayout = abllsLayout(),
) {
  const userId = ctx.userId!;
  const body = ConfirmGridSchema.parse(input);
  const grid = (imp.parsed as Proposal).grid!;
  if (imp.phiDetected && !body.stripPhi)
    throw new HttpError(
      422,
      "The file contains a name, date of birth, or ID. Confirm that none of it is imported to continue.",
    );
  const kept = body.administrations.filter((a) => a.include);
  if (!kept.length) throw new HttpError(422, "Keep at least one administration, or discard the import");
  const known = new Set(grid.administrations.map((a) => a.admin));
  if (kept.some((a) => !known.has(a.admin)) || new Set(kept.map((a) => a.admin)).size !== kept.length)
    throw new HttpError(422, "Unknown administration in this import");

  const issues: string[] = [];
  const valid = kept.map((a) => {
    issues.push(...gridAdminProblems(layout, grid, a));
    const scored = a.items.filter((i) => i.value !== null) as { code: string; value: number }[];
    let totals: ReturnType<typeof sectionTotals> | null = null;
    try {
      totals = sectionTotals(layout, scored);
    } catch {
      // Reported above by gridAdminProblems.
    }
    let v: ReturnType<typeof validateAssessment> | null = null;
    try {
      v = validateAssessment(
        catalog,
        {
          typeKey: imp.typeKey,
          administeredOn: a.administeredOn,
          administeredBy: a.administeredBy,
          notes: a.notes ?? null,
          scores: (totals?.sections ?? []).map((s) => ({
            scaleKey: s.area,
            value: s.value,
            possible: s.possible,
          })),
        },
        asOf,
      );
    } catch (e) {
      const list = (e as { issues?: string[] }).issues;
      issues.push(
        ...(list?.length ? list : [(e as Error).message]).map((m) => `Administration ${a.admin}: ${m}`),
      );
    }
    return { a, scored, v };
  });
  if (issues.length) throw new AssessmentValidationError(issues);

  // Claim the import first, atomically (two confirms at once: only one finds it pending).
  const claimed = await tx.assessmentImport.updateMany({
    where: { id: imp.id, status: "pending" },
    data: { status: "confirmed", reviewerId: userId, reviewedAt: new Date(), phiStripped: imp.phiDetected },
  });
  if (claimed.count !== 1) throw new HttpError(409, "This import was already reviewed");

  const created: string[] = [];
  // Oldest first, so token numbers follow the administrations' order.
  for (const { a, scored, v } of valid.sort((x, y) =>
    x.v!.administeredOn.localeCompare(y.v!.administeredOn),
  )) {
    const proposed = new Map(
      grid.items.map((i) => [i.code, i.cells.find((c) => c.admin === a.admin) ?? null] as const),
    );
    const row = await tx.assessment.create({
      data: {
        orgId: ctx.orgId,
        clientId: imp.clientId,
        typeKey: v!.typeKey,
        administeredOn: dayToDate(v!.administeredOn),
        administeredBy: v!.administeredBy,
        notes: v!.notes,
        source: "import",
        importId: imp.id,
        importPart: a.admin,
        status: "confirmed",
        reviewerId: userId,
        reviewedAt: new Date(),
        createdById: userId,
      },
      select: { id: true },
    });
    let edited = 0;
    let byHand = 0;
    await tx.assessmentItemScore.createMany({
      data: scored.map((i) => {
        const c = parseItemCode(i.code)!;
        const max = layout.sections.find((s) => s.letter === c.letter)!.max[c.item - 1]!;
        const p = proposed.get(c.code) ?? null;
        const changed = !!p && p.value !== i.value;
        if (changed) edited += 1;
        if (!p || p.value === null) byHand += 1;
        return {
          orgId: ctx.orgId,
          assessmentId: row.id,
          itemCode: c.code,
          section: c.letter,
          itemNumber: c.item,
          value: i.value,
          possible: max,
          provenance: {
            importId: imp.id,
            format: imp.format,
            administration: a.admin,
            location: p?.location ?? null,
            confidence: p?.confidence ?? null,
            proposed: p?.value ?? null,
            edited: changed,
            enteredByHand: !p || p.value === null,
            reviewedBy: userId,
          } satisfies Prisma.InputJsonValue,
        };
      }),
    });
    await tx.assessmentScore.createMany({
      data: v!.scores.map((s) => ({
        orgId: ctx.orgId,
        assessmentId: row.id,
        scaleKey: s.scaleKey,
        scaleName: s.scaleName,
        scaleKind: s.scaleKind,
        value: s.value,
        possible: s.possible,
        provenance: {
          importId: imp.id,
          format: imp.format,
          administration: a.admin,
          computedFrom: "item scores",
          reviewedBy: userId,
        },
      })),
    });
    await audit(tx, {
      action: "assessment:confirm",
      entityType: "Assessment",
      entityId: row.id,
      meta: {
        typeKey: v!.typeKey,
        source: "import",
        importId: imp.id,
        administration: a.admin,
        items: scored.length,
        sections: v!.scores.length,
        edited,
        enteredByHand: byHand,
      },
    });
    await afterAssessmentConfirmed(tx, ctx, row.id);
    created.push(row.id);
  }
  await audit(tx, {
    action: "assessment_import:confirm",
    entityType: "AssessmentImport",
    entityId: imp.id,
    meta: {
      assessmentIds: created,
      typeKey: imp.typeKey,
      grid: true,
      administrations: kept.map((a) => a.admin),
      leftOut: body.administrations.filter((a) => !a.include).map((a) => a.admin),
    },
  });
  return { assessmentId: created[0]!, assessmentIds: created, clientId: imp.clientId };
}
