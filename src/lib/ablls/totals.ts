/**
 * ABLLS-R section totals from item scores. Pure, and the only place these numbers are computed
 * (tests/unit/ablls-totals.test.ts). A section is reported only when at least one of its items was
 * scored, and is measured against the whole section's possible points.
 */
import { parseItemCode, sectionOf, type AbllsLayout } from "./codes";

export type ItemScore = { code: string; value: number };

export type SectionTotal = {
  letter: string;
  area: string;
  name: string;
  value: number;
  possible: number;
  /** Items with a score (0 included). */
  scoredItems: number;
  /** Items in the section. */
  items: number;
  percent: number;
};

/** A whole percent of the possible points, rounded half up. */
export function percentOfMax(value: number, possible: number): number {
  if (!(possible > 0)) throw new Error("possible must be more than 0");
  if (value < 0 || value > possible) throw new Error("value must be between 0 and possible");
  return Math.floor((value * 100) / possible + 0.5);
}

/** Plain-sentence problems with a set of item scores (empty when they can be stored). */
export function itemScoreProblems(layout: Pick<AbllsLayout, "sections">, items: ItemScore[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const i of items) {
    const c = parseItemCode(i.code);
    const max = c ? sectionOf(layout, c.letter)?.max[c.item - 1] : undefined;
    if (!c || max === undefined) {
      out.push(`${i.code} is not an ABLLS-R item`);
      continue;
    }
    if (seen.has(c.code)) {
      out.push(`${c.code} is listed twice`);
      continue;
    }
    seen.add(c.code);
    if (!Number.isInteger(i.value) || i.value < 0) out.push(`${c.code}: scores are whole numbers`);
    else if (i.value > max) out.push(`${c.code}: ${i.value} is more than its highest score, ${max}`);
  }
  return out;
}

export function sectionTotals(
  layout: Pick<AbllsLayout, "sections">,
  items: ItemScore[],
): {
  sections: SectionTotal[];
  total: { value: number; possible: number; percent: number | null; sections: number };
} {
  const problems = itemScoreProblems(layout, items);
  if (problems.length) throw new Error(problems.join("; "));
  const sections: SectionTotal[] = [];
  for (const s of layout.sections) {
    const mine = items.filter((i) => parseItemCode(i.code)!.letter === s.letter);
    if (!mine.length) continue;
    const value = mine.reduce((n, i) => n + i.value, 0);
    sections.push({
      letter: s.letter,
      area: s.area,
      name: s.name,
      value,
      possible: s.possible,
      scoredItems: mine.length,
      items: s.max.length,
      percent: percentOfMax(value, s.possible),
    });
  }
  const value = sections.reduce((n, s) => n + s.value, 0);
  const possible = sections.reduce((n, s) => n + s.possible, 0);
  return {
    sections,
    total: {
      value,
      possible,
      percent: possible ? percentOfMax(value, possible) : null,
      sections: sections.length,
    },
  };
}
