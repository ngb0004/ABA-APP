/**
 * The ABLLS-R skills grid layout (seed/ablls_r_grid.yaml): section letters, the catalog area each
 * one scores, item counts, and each item's highest score (its boxes on the grid). Data, not code:
 * loaded and validated once. Structure only (rule 9): codes like "C57", never item wording.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { assessmentCatalog, catalogType, type Catalog } from "../assessments/catalog";
import { ABLLS_TYPE_KEY, type AbllsLayout } from "./codes";

export * from "./codes";

const GroupSchema = z.object({ key: z.string().regex(/^[a-z_]+$/), name: z.string().min(1) }).strict();
const SectionSchema = z
  .object({
    letter: z.string().regex(/^[A-Z]$/),
    area: z.string().regex(/^[a-z][a-z0-9_]*$/),
    group: z.string(),
    max: z.string().regex(/^[1-9]+$/, "one digit (1 to 9) per item"),
  })
  .strict();
const LayoutSchema = z
  .object({
    version: z.number().int().positive(),
    verified: z.boolean(),
    source: z.string().min(1),
    groups: z.array(GroupSchema).min(1),
    sections: z.array(SectionSchema).min(1),
  })
  .strict();

/** Validates a parsed layout document against the catalog. Throws listing every problem. */
export function parseAbllsLayout(doc: unknown, catalog: Catalog): AbllsLayout {
  const r = LayoutSchema.safeParse(doc);
  if (!r.success)
    throw new Error(
      `ABLLS-R grid layout is invalid: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  const type = catalogType(catalog, ABLLS_TYPE_KEY);
  if (!type) throw new Error("ABLLS-R grid layout: the catalog has no ABLLS-R");
  const problems: string[] = [];
  const letters = r.data.sections.map((s) => s.letter);
  const areas = r.data.sections.map((s) => s.area);
  letters.forEach((l, i) => letters.indexOf(l) !== i && problems.push(`section ${l} is listed twice`));
  areas.forEach((a, i) => areas.indexOf(a) !== i && problems.push(`area ${a} is listed twice`));
  const sections = r.data.sections.map((s) => {
    const scale = type.scales.find((c) => c.key === s.area);
    if (!scale) problems.push(`section ${s.letter}: "${s.area}" is not an ABLLS-R area in the catalog`);
    else if (scale.kind !== "score_of_possible")
      problems.push(`section ${s.letter}: "${s.area}" is not a score of possible`);
    if (!r.data.groups.some((g) => g.key === s.group))
      problems.push(`section ${s.letter}: unknown group "${s.group}"`);
    const max = [...s.max].map(Number);
    return {
      letter: s.letter,
      area: s.area,
      name: scale?.name ?? s.area,
      group: s.group,
      max,
      possible: max.reduce((a, b) => a + b, 0),
    };
  });
  for (const s of type.scales)
    if (!areas.includes(s.key)) problems.push(`catalog area "${s.key}" has no grid section`);
  if (problems.length) throw new Error(`ABLLS-R grid layout is invalid: ${problems.join("; ")}`);
  return { ...r.data, sections };
}

export function loadAbllsLayout(
  file = path.join(process.cwd(), "seed/ablls_r_grid.yaml"),
  catalog: Catalog = assessmentCatalog(),
): AbllsLayout {
  return parseAbllsLayout(YAML.parse(readFileSync(file, "utf8")), catalog);
}

let cached: AbllsLayout | null = null;
/** The layout, loaded once per process. */
export function abllsLayout(): AbllsLayout {
  cached ??= loadAbllsLayout();
  return cached;
}
