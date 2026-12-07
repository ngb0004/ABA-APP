/**
 * Bravo Testchild's fictional ABLLS-R item scores: two administrations of the skills grid. Used by
 * the synthetic seed (the first administration is stored, item by item) and by
 * scripts/build-ablls-fixtures.ts (the sample grid files hold both, so importing one adds the
 * second). Synthetic data only; the numbers follow a simple rule, not a real learner.
 */
import type { AbllsLayout } from "../../src/lib/ablls/layout";

/** Fixed dates, so the sample files never change: the first is outside a plan's default window. */
export const BRAVO_ABLLS_DATES = ["2026-03-02", "2026-10-19"] as const;
export const BRAVO_ABLLS_BY = "AS";

/** The sections scored at both administrations, and how much of each was mastered at the first. */
const MASTERED_AT_FIRST: Record<string, number> = {
  A: 0.6,
  B: 0.45,
  C: 0.3,
  D: 0.4,
  E: 0.25,
  F: 0.35,
  G: 0.2,
  H: 0.1,
  I: 0.3,
  K: 0.25,
  L: 0.15,
  U: 0.4,
  V: 0.5,
  W: 0.3,
  X: 0.2,
};
export const BRAVO_ABLLS_SECTIONS = Object.keys(MASTERED_AT_FIRST);

/**
 * Each scored item's score at the two administrations. The first k items of a section are at
 * their highest score, the next one at half (rounded up), the rest 0; three more items are
 * mastered by the second administration. Never lower at the second (the grid is cumulative).
 */
export function bravoAbllsScores(layout: AbllsLayout): { code: string; scores: [number, number] }[] {
  const out: { code: string; scores: [number, number] }[] = [];
  for (const s of layout.sections) {
    const share = MASTERED_AT_FIRST[s.letter];
    if (share === undefined) continue;
    const k1 = Math.floor(s.max.length * share);
    const k2 = Math.min(s.max.length, k1 + 3);
    s.max.forEach((m, i) => {
      const n = i + 1;
      const at = (k: number) => (n <= k ? m : n === k + 1 ? Math.ceil(m / 2) : 0);
      out.push({ code: `${s.letter}${n}`, scores: [at(k1), at(k2)] });
    });
  }
  return out;
}
