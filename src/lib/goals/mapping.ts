/**
 * Skills-assessment areas → goal bank domains (seed/goal_mapping.yaml): which goal templates a
 * low-scoring ABLLS-R section or AFLS area suggests. Data, not code; validated against the
 * assessment catalog and the ABLLS-R grid layout when loaded.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { assessmentCatalog, catalogType, type Catalog } from "../assessments/catalog";
import { abllsLayout, type AbllsLayout } from "../ablls/layout";

const Domains = z.array(z.number().int().min(1).max(99)).min(1).max(5);
const Entry = z.object({ domains: Domains, why: z.string().min(1).max(200) }).strict();
const MappingSchema = z
  .object({
    version: z.number().int().positive(),
    verified: z.boolean(),
    ablls_r: z.record(z.string().regex(/^[A-Z]$/), Entry),
    afls: z.record(z.string(), Entry.extend({ areas: z.record(z.string(), Domains).optional() }).strict()),
  })
  .strict();

export type GoalMapping = {
  verified: boolean;
  /** ABLLS-R catalog area key → domains (through the grid's section letter). */
  ablls: Map<string, { letter: string; domains: number[]; why: string }>;
  /** AFLS module key → its domains, and per-area overrides. */
  afls: Map<string, { domains: number[]; why: string; areas: Map<string, number[]> }>;
};

export function parseGoalMapping(doc: unknown, catalog: Catalog, layout: AbllsLayout): GoalMapping {
  const r = MappingSchema.safeParse(doc);
  if (!r.success)
    throw new Error(
      `Goal mapping is invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  const problems: string[] = [];
  const ablls = new Map<string, { letter: string; domains: number[]; why: string }>();
  for (const [letter, e] of Object.entries(r.data.ablls_r)) {
    const s = layout.sections.find((x) => x.letter === letter);
    if (!s) problems.push(`ABLLS-R section ${letter} is not on the grid`);
    else ablls.set(s.area, { letter, domains: e.domains, why: e.why });
  }
  const afls = catalogType(catalog, "afls");
  const aflsMap = new Map<string, { domains: number[]; why: string; areas: Map<string, number[]> }>();
  for (const [mod, e] of Object.entries(r.data.afls)) {
    const m = afls?.modules.find((x) => x.key === mod);
    if (!m) {
      problems.push(`AFLS module "${mod}" is not in the catalog`);
      continue;
    }
    for (const a of Object.keys(e.areas ?? {}))
      if (!m.scales.some((s) => s.key === a)) problems.push(`AFLS ${mod}: area "${a}" is not in the catalog`);
    aflsMap.set(mod, { domains: e.domains, why: e.why, areas: new Map(Object.entries(e.areas ?? {})) });
  }
  if (problems.length) throw new Error(`Goal mapping is invalid: ${problems.join("; ")}`);
  return { verified: r.data.verified, ablls, afls: aflsMap };
}

export function loadGoalMapping(
  file = path.join(process.cwd(), "seed/goal_mapping.yaml"),
  catalog: Catalog = assessmentCatalog(),
  layout: AbllsLayout = abllsLayout(),
): GoalMapping {
  return parseGoalMapping(YAML.parse(readFileSync(file, "utf8")), catalog, layout);
}

let cached: GoalMapping | null = null;
export function goalMapping(): GoalMapping {
  cached ??= loadGoalMapping();
  return cached;
}

/** The goal bank domains a skills area fits, best first; empty when nothing is mapped. */
export function goalDomainsFor(
  m: GoalMapping,
  typeKey: string,
  module: string | null,
  areaKey: string,
): number[] {
  if (typeKey === "ablls_r") return m.ablls.get(areaKey)?.domains ?? [];
  if (typeKey === "afls" && module) {
    const mod = m.afls.get(module);
    return mod ? (mod.areas.get(areaKey) ?? mod.domains) : [];
  }
  return [];
}
