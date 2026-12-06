/** Right-of-access request timeline (45 CFR 164.524(b)(2)): act on a request within 30 days. */
import { addDays, diffDays, type Day } from "../dates";

export const RECORD_REQUEST_DAYS = 30;

export const recordRequestDue = (requestedOn: Day): Day => addDays(requestedOn, RECORD_REQUEST_DAYS);

export type RecordRequestState =
  | { status: "delivered"; deliveredOn: Day }
  | { status: "open"; dueOn: Day; daysLeft: number }
  | { status: "overdue"; dueOn: Day; daysOverdue: number };

/** Where a request stands today: delivered, open (days left, 0 on the due day), or overdue. */
export function recordRequestState(
  r: { requestedOn: Day; deliveredOn: Day | null },
  asOf: Day,
): RecordRequestState {
  if (r.deliveredOn) return { status: "delivered", deliveredOn: r.deliveredOn };
  const dueOn = recordRequestDue(r.requestedOn);
  const left = diffDays(dueOn, asOf);
  return left >= 0
    ? { status: "open", dueOn, daysLeft: left }
    : { status: "overdue", dueOn, daysOverdue: -left };
}

/**
 * The status badge for a request: delivered (ok), due today (danger: the last day of the window),
 * due in N days (warn), or overdue (danger).
 */
export function recordRequestBadge(
  s: RecordRequestState,
  methodLabel?: string,
): { level: "ok" | "warn" | "danger"; text: string } {
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  if (s.status === "delivered")
    return { level: "ok", text: `delivered ${s.deliveredOn}${methodLabel ? ` · ${methodLabel}` : ""}` };
  if (s.status === "overdue") return { level: "danger", text: `overdue by ${days(s.daysOverdue)}` };
  if (s.daysLeft === 0) return { level: "danger", text: "due today" };
  return { level: "warn", text: `due in ${days(s.daysLeft)}` };
}
