import { z } from "zod";
import { assertClientAccess } from "../access/clients";
import { audit } from "../audit";
import { celebrationsEnabled } from "../celebrate";
import { db, withOrg, type OrgCtx } from "../db";
import { HttpError } from "../log";
import { sectionDone } from "../plan/sections";

/**
 * Celebrations (src/lib/celebrate.ts): the signed-in person's own on/off preference, and the
 * counts a celebration shows ("13 of 23 sections approved"). Counts only, never client details.
 */

export const CelebrationsPreferenceSchema = z.object({ showCelebrations: z.boolean() }).strict();

/** Whether this person sees celebrations (identity rows are global: only the flag is read). */
export async function showCelebrationsFor(userId: string): Promise<boolean> {
  const u = await db().user.findUnique({ where: { id: userId }, select: { showCelebrations: true } });
  return celebrationsEnabled(u?.showCelebrations);
}

/** Turns celebrations on or off for the signed-in person only (any role), audited like other settings. */
export async function setCelebrationsPreference(ctx: OrgCtx, input: unknown) {
  const { showCelebrations } = CelebrationsPreferenceSchema.parse(input);
  if (!ctx.userId) throw new HttpError(401, "Sign in first");
  const userId = ctx.userId;
  return withOrg(ctx, async (tx) => {
    const before = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { showCelebrations: true },
    });
    if (before.showCelebrations !== showCelebrations)
      await tx.user.update({ where: { id: userId }, data: { showCelebrations } });
    await audit(tx, {
      action: "user:preferences_update",
      entityType: "User",
      entityId: userId,
      meta: { showCelebrations, previous: before.showCelebrations },
    });
    return { showCelebrations };
  });
}

/** How many of a plan's sections are done (approved, or marked not applicable), as the plan page counts them. */
export async function planSectionProgress(ctx: OrgCtx, planId: string) {
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    const sections = await tx.planSection.findMany({ where: { planId }, select: { state: true } });
    return { done: sections.filter((s) => sectionDone(s.state)).length, total: sections.length };
  });
}

/** How many of a goal's client's current goals (not discontinued) are approved. */
export async function goalApprovalProgress(ctx: OrgCtx, goalId: string) {
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Goal", goalId);
    const g = await tx.goal.findUniqueOrThrow({ where: { id: goalId }, select: { clientId: true } });
    const goals = await tx.goal.findMany({
      where: { clientId: g.clientId, progressStatus: { not: "discontinued" } },
      select: { status: true },
    });
    return { done: goals.filter((x) => x.status === "approved").length, total: goals.length };
  });
}
