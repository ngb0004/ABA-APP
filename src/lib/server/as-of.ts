import { practiceToday } from "../clock";
import type { Day } from "../dates";
import { withOrg, type OrgCtx, type Tx } from "../db";
import { DEFAULT_TIME_ZONE, isTimeZone } from "../time-format";

/**
 * "Today" for due dates: the day in the practice's time zone (Eastern when not given), never the
 * UTC day. APP_AS_OF pins it for demos and end-to-end tests. Prefer practiceAsOf(ctx), which uses
 * the practice's own zone.
 */
export function asOfToday(timeZone: string = DEFAULT_TIME_ZONE): Day {
  return practiceToday(timeZone);
}

/** The practice's time zone (Eastern until it picks one). */
export async function orgTimeZone(tx: Tx, orgId: string): Promise<string> {
  const org = await tx.org.findUnique({ where: { id: orgId }, select: { settings: true } });
  const tz = (org?.settings as { timeZone?: unknown } | null)?.timeZone;
  return typeof tz === "string" && isTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

/** Today for this practice: the day in its own time zone, or the pinned day. */
export async function practiceAsOf(ctx: OrgCtx): Promise<Day> {
  if (process.env.APP_AS_OF) return process.env.APP_AS_OF;
  return practiceToday(await withOrg(ctx, (tx) => orgTimeZone(tx, ctx.orgId)));
}
