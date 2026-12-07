import { z } from "zod";
import { api, readJson } from "@/lib/server/api";
import { planSectionProgress } from "@/lib/services/celebrations";
import { markSectionNotApplicable } from "@/lib/services/plans";

const Body = z.object({ reason: z.string().min(1).max(500) });

export const POST = api<{ id: string; key: string }>(async (req, ctx, { id, key }) => {
  const s = await markSectionNotApplicable(ctx, id, key, (await readJson(req, Body)).reason);
  // Counts only, so marking the last open section can be celebrated like approving it.
  return s.newlyDone ? { ...s, progress: await planSectionProgress(ctx, id) } : s;
});
