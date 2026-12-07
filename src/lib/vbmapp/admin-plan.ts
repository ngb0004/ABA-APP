/**
 * Where each administration in an imported workbook goes, so a verified administration is never
 * replaced silently. When the client already has an administration with the same number, the BCBA
 * chooses: replace it (only after a confirmation that names what is replaced) or import the
 * workbook's administration as a new one under the next free number. The default is "new" when the
 * test dates differ (an older workbook must not overwrite newer scores) and "replace" only when
 * they match (a corrected re-import of the same test).
 *
 * Pure logic: the service loads the records and applies the plan.
 */

export type AdminChoice = "replace" | "new";

export type ExistingAdmin = {
  id: string;
  adminNumber: number;
  testDate: string | null;
  total: number | null;
  verified: boolean;
};

export type IncomingAdmin = { adminNumber: number; testDate: string | null; total: number };

export type AdminConflict = {
  /** The workbook's administration number (and the existing one it matches). */
  adminNumber: number;
  existing: { testDate: string | null; total: number | null; verified: boolean };
  incoming: { testDate: string | null; total: number };
  sameDate: boolean;
  defaultChoice: AdminChoice;
  /** The number it gets if imported as a new administration. */
  newNumber: number;
};

export type AdminPlacement = {
  /** The workbook's administration number. */
  from: number;
  /** The administration number it is saved under. */
  to: number;
  /** The existing administration it replaces, if any. */
  replaces: ExistingAdmin | null;
};

/** Numbers given to administrations imported as new, in workbook order after every number in use. */
function newNumbers(incoming: IncomingAdmin[], existing: ExistingAdmin[], asNew: number[]) {
  let next = Math.max(0, ...existing.map((e) => e.adminNumber), ...incoming.map((a) => a.adminNumber)) + 1;
  const out = new Map<number, number>();
  for (const n of [...asNew].sort((a, b) => a - b)) out.set(n, next++);
  return out;
}

export function adminConflicts(incoming: IncomingAdmin[], existing: ExistingAdmin[]): AdminConflict[] {
  const clashing = incoming.filter((a) => existing.some((e) => e.adminNumber === a.adminNumber));
  // Shown numbers assume every clash is imported as new (the safe choice).
  const nums = newNumbers(
    incoming,
    existing,
    clashing.map((a) => a.adminNumber),
  );
  return clashing.map((a) => {
    const e = existing.find((x) => x.adminNumber === a.adminNumber)!;
    const sameDate = !!a.testDate && a.testDate === e.testDate;
    return {
      adminNumber: a.adminNumber,
      existing: { testDate: e.testDate, total: e.total, verified: e.verified },
      incoming: { testDate: a.testDate, total: a.total },
      sameDate,
      defaultChoice: sameDate ? "replace" : "new",
      newNumber: nums.get(a.adminNumber)!,
    };
  });
}

/** The sentence a replace must be confirmed with: what goes, and what takes its place. */
export function replaceSummary(c: AdminConflict): string {
  const d = (x: string | null) => x ?? "no date";
  const t = (x: number | null) => (x === null ? "no total" : `total ${x}`);
  return (
    `Administration ${c.adminNumber} (${d(c.existing.testDate)}, ${t(c.existing.total)}) will be replaced by ` +
    `the workbook's administration ${c.adminNumber} (${d(c.incoming.testDate)}, ${t(c.incoming.total)}).`
  );
}

/**
 * Where each workbook administration is saved. Every clash needs an explicit choice: none is
 * returned as `missing` rather than guessed.
 */
export function placeAdministrations(
  incoming: IncomingAdmin[],
  existing: ExistingAdmin[],
  choices: Record<string, AdminChoice | undefined>,
): { ok: true; placements: AdminPlacement[] } | { ok: false; missing: AdminConflict[] } {
  const conflicts = adminConflicts(incoming, existing);
  const missing = conflicts.filter((c) => !choices[String(c.adminNumber)]);
  if (missing.length) return { ok: false, missing };
  const asNew = conflicts.filter((c) => choices[String(c.adminNumber)] === "new").map((c) => c.adminNumber);
  const nums = newNumbers(incoming, existing, asNew);
  return {
    ok: true,
    placements: incoming.map((a) => {
      const to = nums.get(a.adminNumber) ?? a.adminNumber;
      const replaces = nums.has(a.adminNumber)
        ? null
        : (existing.find((e) => e.adminNumber === a.adminNumber) ?? null);
      return { from: a.adminNumber, to, replaces };
    }),
  };
}
