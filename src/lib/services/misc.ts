import { assertClientIdAccess } from "../access/clients";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { audit } from "../audit";
import { withOrg, type OrgCtx } from "../db";
import { ageYears, toDay, type Day } from "../dates";
import { masteryDefaults, tokenizeMastery } from "../goals/tokenize";
import { validateDraft, validateSubmission, FIELD_BY_ID, type IntakeAnswers } from "../intake/schema";
import { HttpError } from "../log";
import { can, requirePermission } from "../permissions";
import { assertClientActive } from "./client-status";

/**
 * Save intake answers. The payload covers the fields it names: a field sent with an answer is
 * replaced by it, and a field sent as `null` was cleared and is removed (so an unticked safety
 * answer stops raising its flag). Fields not named keep their stored answer (a role that cannot
 * see restricted fields never sends them, and must not wipe them).
 *
 * A draft save keeps what is well-formed and reports the rest (a half-typed table row must not
 * block every other answer from saving). A failed Submit still saves the draft, then refuses.
 */
export async function saveIntake(
  ctx: OrgCtx,
  clientId: string,
  answers: unknown,
  submit: boolean,
  asOf: Day,
): Promise<{ status: string; issues: string[] }> {
  requirePermission(ctx.role, "intake:write");
  const raw = z.record(z.string(), z.unknown()).safeParse(answers);
  if (!raw.success) throw new HttpError(422, "Answers must be an object");
  const cleared = Object.keys(raw.data).filter((k) => raw.data[k] === null);
  const given = Object.fromEntries(Object.entries(raw.data).filter(([, v]) => v !== null));
  const unknown = cleared.filter((k) => !FIELD_BY_ID.has(k));
  if (unknown.length) throw new HttpError(422, unknown.map((k) => `${k}: Unknown field`).join("; "));
  const draft = validateDraft(given);
  // Unknown fields are a broken client, not a half-typed answer.
  const bad = draft.issues.filter((i) => !FIELD_BY_ID.has(i.fieldId));
  if (bad.length) throw new HttpError(422, bad.map((i) => `${i.fieldId}: ${i.message}`).join("; "));
  // Restricted answers can only be written (or cleared) by roles that may read them.
  if (
    !can(ctx.role, "client:read_restricted") &&
    Object.keys(raw.data).some((k) => FIELD_BY_ID.get(k)?.sensitivity === "restricted")
  )
    throw new HttpError(403, "Restricted fields are BCBA only");
  const invalid = draft.issues.map((i) => `${FIELD_BY_ID.get(i.fieldId)?.label ?? i.fieldId}: ${i.message}`);
  const result = await withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const client = await tx.client.findUniqueOrThrow({ where: { id: clientId }, include: { intakes: true } });
    const existing = client.intakes[0];
    const before = (existing?.answers ?? {}) as IntakeAnswers;
    const merged: IntakeAnswers = { ...before, ...draft.answers };
    for (const k of cleared) delete merged[k];
    let refusal: string | null = null;
    if (submit) {
      const v = validateSubmission(merged, ageYears(toDay(client.dob), asOf));
      if (!v.ok || invalid.length)
        refusal = `Answer every field or mark it none / not applicable: ${[
          ...new Set([
            ...draft.issues.map((i) => FIELD_BY_ID.get(i.fieldId)?.label ?? i.fieldId),
            ...v.issues.map((i) => FIELD_BY_ID.get(i.fieldId)?.label ?? i.fieldId),
          ]),
        ].join("; ")}`;
    }
    const submitted = submit && !refusal;
    const status = submitted ? "submitted" : (existing?.status ?? "draft");
    const data = {
      answers: merged as Prisma.InputJsonValue,
      status,
      ...(submitted ? { submittedAt: new Date() } : {}),
    };
    const intakeId = existing
      ? (await tx.intake.update({ where: { id: existing.id }, data, select: { id: true } })).id
      : (await tx.intake.create({ data: { orgId: ctx.orgId, clientId, ...data }, select: { id: true } })).id;
    // Which fields changed, by id only (never the answers themselves).
    const changed = Object.keys(draft.answers).filter((k) => !sameJson(before[k], draft.answers[k]));
    const removed = cleared.filter((k) => k in before);
    await audit(tx, {
      action: submitted ? "intake:submit" : "intake:save",
      entityType: "Intake",
      entityId: intakeId,
      meta: {
        clientId,
        changedFields: changed,
        clearedFields: removed,
        ...(refusal ? { submitRefused: true } : {}),
      },
    });
    return { status, refusal };
  });
  if (result.refusal) throw new HttpError(422, result.refusal, undefined, { draftSaved: true });
  return { status: result.status, issues: invalid };
}

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const DEFICIT_FOR: Record<string, string> = {
  communication: "communication",
  social_play: "social_interaction",
  behavior_reduction: "restricted_repetitive_behavior",
  replacement: "communication",
  caregiver: "communication",
  other: "adaptive",
};

export async function addGoalFromTemplate(ctx: OrgCtx, clientId: string, templateId: string) {
  requirePermission(ctx.role, "goal:write");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    await assertClientActive(tx, clientId);
    const t = await tx.goalTemplate.findUniqueOrThrow({ where: { id: templateId } });
    const client = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      include: {
        diagnoses: { orderBy: [{ isPrimary: "desc" }, { icd10Code: "asc" }] },
        plans: { where: { status: "draft" }, orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    const max = await tx.goal.aggregate({ where: { clientId }, _max: { ordinal: true } });
    const ordinal = (max._max.ordinal ?? 0) + 1;
    const deficit = DEFICIT_FOR[t.category] ?? "communication";
    const dx =
      client.diagnoses.find((d) => d.deficitAreas.includes(deficit)) ??
      client.diagnoses.find((d) => d.isPrimary) ??
      client.diagnoses[0];
    // The baseline placeholder becomes a sourced token; other brackets stay for the BCBA to fill.
    const rationale = t.rationaleText.replace(/\[X\]%/g, `{{goal.${ordinal}.baseline_pct}}`);
    const goal = await tx.goal.create({
      data: {
        orgId: ctx.orgId,
        clientId,
        planId: client.plans[0]?.id ?? null,
        templateId: t.id,
        diagnosisId: dx?.id ?? null,
        ordinal,
        domain: t.domainName,
        tier: t.tier,
        category: t.category,
        deficitArea: deficit,
        measure: t.category === "behavior_reduction" ? "frequency" : "percent",
        linkedMilestones: t.linkedMilestones as Prisma.InputJsonValue,
        objective: tokenizeMastery(t.goalText, ordinal),
        ...masteryDefaults(t.goalText),
        rationalePattern: t.rationalePattern,
        rationale,
        baselineSource: { kind: "datapoints", window: "first_3" },
      },
    });
    await audit(tx, { action: "goal:create", entityType: "Goal", entityId: goal.id, meta: { templateId } });
    return goal;
  });
}

export async function listAudit(ctx: OrgCtx, limit = 200) {
  requirePermission(ctx.role, "audit:read");
  return withOrg(ctx, (tx) => tx.auditEvent.findMany({ orderBy: { createdAt: "desc" }, take: limit }));
}
