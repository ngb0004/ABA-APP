/**
 * One "today" and one way to show stored instants, so every day the app displays agrees.
 *
 * - Today is the calendar day in the practice's time zone (not the UTC day, which in a US evening
 *   is already tomorrow), unless APP_AS_OF pins it (demos and end-to-end tests).
 * - A stored instant (an export, a plan's creation, an audit event) is shown in the practice's
 *   zone. On a pinned clock nothing can have happened after "today": an instant on a later real
 *   day (something done on the demo since its calendar was pinned) is shown on the pinned day, at
 *   the same time of day, instead of a date after it. Instants up to the pinned day (the dated
 *   scenario data) show as they are. The stored value never changes; only its display does.
 *
 * Pure: the pinned day and the current instant can be passed in (tests), and default to
 * APP_AS_OF and the real clock.
 */
import { diffDays, type Day } from "./dates";
import { dayInZone, DEFAULT_TIME_ZONE, formatDateTime, isTimeZone } from "./time-format";

const MS_PER_DAY = 86_400_000;

export type ClockOptions = {
  /** The pinned day (APP_AS_OF); `null` for the real clock. Defaults to the environment. */
  asOf?: string | null;
  /** The current instant (for today on the real clock). Defaults to now. */
  now?: Date;
};

const pinned = (o: ClockOptions) => (o.asOf !== undefined ? o.asOf : (process.env.APP_AS_OF ?? null));

/** Today in the practice's zone, or the pinned day. */
export function practiceToday(timeZone: string | null | undefined, o: ClockOptions = {}): Day {
  return pinned(o) ?? dayInZone(o.now ?? new Date(), timeZone ?? DEFAULT_TIME_ZONE);
}

/**
 * Whole days an instant is moved back for display: to the pinned day when it falls after it, else
 * 0 (and always 0 on the real clock).
 */
export function displayOffsetDays(
  date: Date,
  timeZone: string | null | undefined,
  o: ClockOptions = {},
): number {
  const asOf = pinned(o);
  if (!asOf) return 0;
  return Math.min(0, diffDays(asOf, dayInZone(date, timeZone ?? DEFAULT_TIME_ZONE)));
}

/** How far the zone's wall clock is ahead of UTC at an instant, in ms (changes across daylight saving). */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const wall = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  return wall - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The instant as it is shown: never after the pinned day (same time of day on the wall clock,
 * moved by whole calendar days, even across a daylight-saving change).
 */
export function shownInstant(date: Date, timeZone: string | null | undefined, o: ClockOptions = {}): Date {
  const offset = displayOffsetDays(date, timeZone, o);
  if (!offset) return date;
  const tz = timeZone && isTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  const moved = new Date(date.getTime() + offset * MS_PER_DAY);
  return new Date(moved.getTime() + zoneOffsetMs(date, tz) - zoneOffsetMs(moved, tz));
}

/** A stored instant as "Oct 30, 2026, 11:00 PM ET" in the practice's zone (on the demo calendar if pinned). */
export function formatInstant(
  date: Date,
  timeZone: string | null | undefined,
  opts: { seconds?: boolean } & ClockOptions = {},
): string {
  return formatDateTime(shownInstant(date, timeZone, opts), timeZone, opts);
}

/** The day a stored instant falls on in the practice's zone (on the demo calendar if pinned). */
export function instantDay(date: Date, timeZone: string | null | undefined, o: ClockOptions = {}): Day {
  return dayInZone(shownInstant(date, timeZone, o), timeZone);
}
