/**
 * Frozen approvals. When the BCBA approves a section, the values its {{tokens}} render to are
 * stored with it (plan_section.approvedValues). The plan page, the packet and every export render
 * approved text from that snapshot, so the document says what the BCBA approved. If a live value
 * later differs, the section shows "Values changed since approval" (old → new) and export is
 * blocked until the BCBA re-approves.
 */
import { z } from "zod";
import { renderTokens, SourcedContext, tokensIn, type SourcedContext as Ctx } from "../firewall";

const FrozenValueSchema = z.object({
  value: z.union([z.string(), z.number()]),
  display: z.string(),
  label: z.string(),
  source: z.object({
    kind: z.string(),
    id: z.string().optional(),
    field: z.string().optional(),
    description: z.string(),
    href: z.string().optional(),
  }),
  anchor: z.string().optional(),
  title: z.string().optional(),
});
export const FrozenValuesSchema = z.record(z.string(), FrozenValueSchema);
export type FrozenValue = z.infer<typeof FrozenValueSchema>;
export type FrozenValues = z.infer<typeof FrozenValuesSchema>;

/** A stored snapshot, or null when there is none or it does not parse (treated as not recorded). */
export function parseFrozen(json: unknown): FrozenValues | null {
  if (json === null || json === undefined) return null;
  const r = FrozenValuesSchema.safeParse(json);
  return r.success ? r.data : null;
}

/** The placeholders the renderer resolves to sourced values, as tokens. Mirrors renderTokens. */
function withPlaceholderTokens(text: string, ctx: { has(k: string): boolean }): string {
  if (ctx.has("client.name")) text = text.replace(/\[Client\]/g, "{{client.name}}");
  if (ctx.has("caregiver.primary")) text = text.replace(/\[Caregiver\]/g, "{{caregiver.primary}}");
  return text;
}

/** Every value key the text renders, sorted and unique. */
export function usedValueKeys(text: string, ctx: { has(k: string): boolean }): string[] {
  return [...new Set(tokensIn(withPlaceholderTokens(text, ctx)))].sort();
}

/** The snapshot stored at approval: each used value as the reader sees it, with its source. */
export function snapshotValues(text: string, live: Ctx): FrozenValues {
  const out: FrozenValues = {};
  for (const key of usedValueKeys(text, live)) {
    const v = live.get(key);
    if (!v) throw new Error(`Cannot approve a reference to an unknown value: ${key}`);
    out[key] = {
      value: v.value,
      display: v.display,
      label: v.label,
      source: { ...v.source },
      ...(v.anchor ? { anchor: v.anchor } : {}),
      ...(v.title ? { title: v.title } : {}),
    };
  }
  return out;
}

/** A context holding exactly the snapshot, for the ordinary renderer. */
export function frozenContext(snap: FrozenValues): SourcedContext {
  return new SourcedContext(Object.entries(snap).map(([key, v]) => ({ key, ...v })));
}

/** Approved text renders from its snapshot; anything without one renders from live values. */
export function renderApprovedText(
  text: string,
  snap: FrozenValues | null,
  live: Ctx,
  mode: "html" | "text",
): string {
  if (!snap) return renderTokens(text, live, mode);
  // Placeholders resolve as they did at approval: the snapshot holds client.name when it was used.
  return renderTokens(text, frozenContext(snap), mode);
}

export type ValueChange = { key: string; label: string; old: string | null; new: string | null };
export type SectionDrift = {
  /** unchanged; changed (see changes); not_recorded: approved before snapshots, and the text uses values. */
  status: "unchanged" | "changed" | "not_recorded";
  changes: ValueChange[];
};

const same = (a: string | number, b: string | number) => String(a) === String(b);

/** How the live values differ from the snapshot taken at approval. */
export function sectionValueDrift(text: string, snap: FrozenValues | null, live: Ctx): SectionDrift {
  if (!snap) {
    return usedValueKeys(text, live).length || /\{\{/.test(text)
      ? { status: "not_recorded", changes: [] }
      : { status: "unchanged", changes: [] };
  }
  const changes: ValueChange[] = [];
  for (const key of Object.keys(snap).sort()) {
    const was = snap[key]!;
    const now = live.get(key);
    if (!now) changes.push({ key, label: was.label, old: was.display, new: null });
    else if (now.display !== was.display || !same(now.value, was.value))
      changes.push({ key, label: was.label, old: was.display, new: now.display });
  }
  return { status: changes.length ? "changed" : "unchanged", changes };
}

const GOAL_KEY = /^goal\.(\d+)\.(.+)$/;

/** Snapshot keys follow goal tokens when an earlier goal is removed (src/lib/goals/renumber.ts). */
export function renumberFrozenGoalKeys(snap: FrozenValues, removedOrdinal: number): FrozenValues {
  const out: FrozenValues = {};
  for (const [key, v] of Object.entries(snap)) {
    const m = key.match(GOAL_KEY);
    const n = m ? Number(m[1]) : 0;
    if (m && n > removedOrdinal) out[`goal.${n - 1}.${m[2]}`] = v;
    else if (!m || n !== removedOrdinal) out[key] = v;
  }
  return out;
}
