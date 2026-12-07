/**
 * Where each administration in an imported workbook goes, so a verified administration is never
 * replaced silently. When the client already has an administration with the same number, the BCBA
 * chooses: replace it (only after a confirmation that names what is replaced), keep the one on file
 * and skip the workbook's ("skip": a cumulative workbook brings back tests already on file), or
 * import the workbook's administration as a new one under the next free number. The default is
 * "replace" only when the dates match (a corrected re-import of the same test), "skip" when the
 * workbook's test is older than one on file, else "new".
 *
 * Administration numbers follow the test dates: the highest number is the latest test, which plans,
 * packets, goals and the reauthorization date check read as "current". So "new" is offered only for a
 * test dated after every one on file, and any placement that would number an older test above a newer
 * one is refused (chronologyProblem).
 *
 * Pure logic: the service loads the records and applies the plan.
 */

export type AdminChoice = "replace" | "new" | "skip";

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
  /**
   * Whether "new" is offered: only for a test dated after every dated administration on file (a
   * higher number must never hold an older test).
   */
  newAllowed: boolean;
};

export type AdminPlacement = {
  /** The workbook's administration number. */
  from: number;
  /** The administration number it is saved under. */
  to: number;
  /** The existing administration it replaces, if any. */
  replaces: ExistingAdmin | null;
  /** Kept on file: the workbook's administration is not saved (its number points at the one on file). */
  skip?: boolean;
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
    const latestOnFile = existing
      .map((x) => x.testDate)
      .filter((d): d is string => !!d)
      .sort()
      .at(-1);
    const newAllowed = !latestOnFile || (!!a.testDate && a.testDate > latestOnFile);
    const older = !!a.testDate && !!latestOnFile && a.testDate < latestOnFile;
    return {
      adminNumber: a.adminNumber,
      existing: { testDate: e.testDate, total: e.total, verified: e.verified },
      incoming: { testDate: a.testDate, total: a.total },
      sameDate,
      defaultChoice: sameDate ? "replace" : older || !newAllowed ? "skip" : "new",
      newNumber: nums.get(a.adminNumber)!,
      newAllowed,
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
  const choiceOf = (n: number) => choices[String(n)];
  const asNew = conflicts.filter((c) => choiceOf(c.adminNumber) === "new").map((c) => c.adminNumber);
  const nums = newNumbers(incoming, existing, asNew);
  return {
    ok: true,
    placements: incoming.map((a) => {
      const to = nums.get(a.adminNumber) ?? a.adminNumber;
      const clash = conflicts.some((c) => c.adminNumber === a.adminNumber);
      if (clash && choiceOf(a.adminNumber) === "skip")
        return { from: a.adminNumber, to: a.adminNumber, replaces: null, skip: true };
      const replaces = nums.has(a.adminNumber)
        ? null
        : (existing.find((e) => e.adminNumber === a.adminNumber) ?? null);
      return { from: a.adminNumber, to, replaces };
    }),
  };
}

/**
 * After the placement, administration numbers must follow the test dates (dated ones; an undated
 * administration is not ordered). Returns the plain sentence explaining the first test that would be
 * numbered out of order, or null.
 */
export function chronologyProblem(
  incoming: IncomingAdmin[],
  existing: ExistingAdmin[],
  placements: AdminPlacement[],
): string | null {
  const replaced = new Set(placements.filter((p) => p.replaces).map((p) => p.to));
  const all = [
    ...existing
      .filter((e) => !replaced.has(e.adminNumber))
      .map((e) => ({ n: e.adminNumber, date: e.testDate, from: null as number | null })),
    ...placements
      .filter((p) => !p.skip)
      .map((p) => ({
        n: p.to,
        date: incoming.find((a) => a.adminNumber === p.from)?.testDate ?? null,
        from: p.from,
      })),
  ]
    .filter((x): x is { n: number; date: string; from: number | null } => !!x.date)
    .sort((a, b) => a.n - b.n);
  for (let i = 1; i < all.length; i++) {
    const [prev, cur] = [all[i - 1]!, all[i]!];
    if (cur.date < prev.date) {
      const which = (x: typeof cur) =>
        x.from === null ? `administration ${x.n} on file` : `the workbook's administration ${x.from}`;
      return (
        `Administration numbers follow the test dates, but ${which(cur)} (${cur.date}) would be numbered ` +
        `${cur.n}, after ${which(prev)} (${prev.date}). Keep the one on file for an older test, or enter it ` +
        `by hand as a separate assessment.`
      );
    }
  }
  return null;
}
