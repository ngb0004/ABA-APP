/**
 * ABLLS-R grid shapes and item codes, without file access (safe in the browser). The layout data
 * itself is loaded by layout.ts from seed/ablls_r_grid.yaml.
 */
export const ABLLS_TYPE_KEY = "ablls_r";

export type AbllsSection = {
  letter: string;
  /** Catalog scale key, e.g. "receptive_language". */
  area: string;
  /** Catalog scale name, e.g. "Receptive Language". */
  name: string;
  group: string;
  /** Highest score of each item, item 1 first. */
  max: number[];
  /** Sum of the items' highest scores. */
  possible: number;
};
export type AbllsLayout = {
  version: number;
  verified: boolean;
  source: string;
  groups: { key: string; name: string }[];
  sections: AbllsSection[];
};

export type ItemCode = { code: string; letter: string; item: number };

/** "C57", "c 57", "C-57" → C57. Null when it is not an item code shape. */
export function parseItemCode(text: string): ItemCode | null {
  const m = /^([A-Za-z])\s?-?\s?(\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const item = Number(m[2]);
  if (item < 1) return null;
  const letter = m[1]!.toUpperCase();
  return { code: `${letter}${item}`, letter, item };
}

export function sectionOf(layout: Pick<AbllsLayout, "sections">, letter: string): AbllsSection | undefined {
  return layout.sections.find((s) => s.letter === letter);
}

/** An item's highest score, or null when the code is not on the grid (e.g. "C58", "O3"). */
export function itemMax(layout: Pick<AbllsLayout, "sections">, code: string): number | null {
  const c = parseItemCode(code);
  if (!c) return null;
  return sectionOf(layout, c.letter)?.max[c.item - 1] ?? null;
}

/** Every item code on the grid, in grid order (A1, A2, … Z28). */
export function allItemCodes(layout: Pick<AbllsLayout, "sections">): string[] {
  return layout.sections.flatMap((s) => s.max.map((_, i) => `${s.letter}${i + 1}`));
}
