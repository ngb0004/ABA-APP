import { z } from "zod";
import { HttpError } from "@/lib/log";
import { api } from "@/lib/server/api";
import { asOfToday } from "@/lib/server/as-of";
import { planSectionProgress } from "@/lib/services/celebrations";
import { approveSection } from "@/lib/services/plans";

/** acceptChangedValues: re-approve an approved section with the values that changed since approval. */
const Body = z.object({ acceptChangedValues: z.boolean().optional() }).strict();

export const POST = api<{ id: string; key: string }>(async (req, ctx, { id, key }) => {
  const text = await req.text();
  let raw: unknown = {};
  try {
    if (text.trim()) raw = JSON.parse(text);
  } catch {
    throw new HttpError(400, "The request body is not valid JSON");
  }
  const body = Body.parse(raw);
  const s = await approveSection(ctx, id, key, asOfToday(), body);
  // Counts only, for the approver's celebration ("13 of 23 sections approved").
  return { state: s.state, progress: await planSectionProgress(ctx, id) };
});
