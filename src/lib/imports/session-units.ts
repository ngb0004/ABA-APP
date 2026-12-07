/**
 * Reading one cell of a session export: dates, clock times, durations, service codes, status, and
 * place of service. Pure functions; nothing here guesses a number that is not in the file. Units
 * computed from a duration use the CPT time rule (a unit is reached once more than half of it has
 * passed), and the import shows where each number came from.
 */
import { dayToDate, toDay, type Day } from "../dates";
import { CPT_CODES } from "../services/records";

type CptCode = (typeof CPT_CODES)[number];

/** Minutes per unit for each CPT code the app tracks (all adaptive behavior codes are 15-minute codes). */
export const UNIT_MINUTES: Record<CptCode, number> = Object.fromEntries(
  CPT_CODES.map((c) => [c, 15]),
) as Record<CptCode, number>;

/**
 * Units for a number of minutes of one timed 15-minute code: whole units, plus one more when the
 * remainder is at least 8 minutes (more than half a unit). Under 8 minutes is no unit at all.
 */
export function unitsFromMinutes(minutes: number, unitMinutes = 15): number {
  if (!Number.isInteger(minutes) || minutes < 0) throw new Error("Minutes must be a whole number ≥ 0");
  const whole = Math.floor(minutes / unitMinutes);
  return whole + (minutes % unitMinutes > unitMinutes / 2 ? 1 : 0);
}

/** Minutes from start to end on the same day; null when the end is before the start. */
export function durationMinutes(start: number, end: number): number | null {
  return end >= start ? end - start : null;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function realDay(y: number, m: number, d: number): Day | null {
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const s = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const dt = dayToDate(s);
  return !Number.isNaN(dt.getTime()) && toDay(dt) === s ? s : null;
}

/**
 * A date with a time and a time zone (Z or an offset such as +00:00 or -0500). Exactly midnight UTC
 * ("2026-09-14T00:00:00Z") is how many systems write a date with no time, so it stays a plain date.
 */
export function hasZoneOffset(raw: string): boolean {
  if (/[T ]00:00(?::00(?:\.0+)?)?\s*(?:Z|[+-]00(?::?00)?)$/i.test(raw.trim())) return false;
  return /\d[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)$/i.test(raw.trim());
}

/**
 * A date of service: ISO (2026-09-14, with or without a time), US month/day/year (9/14/2026,
 * 9/14/26), "Sep 14, 2026", or "14-Sep-2026". Day/month/year is not guessed: 13/01/2026 is refused.
 */
export function parseDay(raw: string): Day | null {
  const v = raw.trim();
  // A timestamp with a time zone ("…T01:30:00Z", "…+00:00") is an instant, not a day of service:
  // its calendar date can be the next day in the practice's time zone. Refused, never shifted.
  if (hasZoneOffset(v)) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(v);
  if (m) return realDay(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:\s.*)?$/.exec(v);
  if (m) return realDay(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[1]!, +m[2]!);
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(v);
  if (m) {
    const mo = MONTHS[m[1]!.toLowerCase().slice(0, m[1]!.toLowerCase().startsWith("sept") ? 4 : 3)];
    return mo ? realDay(+m[3]!, mo, +m[2]!) : null;
  }
  m = /^(\d{1,2})[- ]([A-Za-z]{3,9})[- ](\d{4})$/.exec(v);
  if (m) {
    const mo = MONTHS[m[2]!.toLowerCase().slice(0, 3)];
    return mo ? realDay(+m[3]!, mo, +m[1]!) : null;
  }
  return null;
}

/**
 * A clock time as minutes after midnight: "9:00 AM", "13:15", "9:00:00", "9am", a date with a time
 * ("2026-09-14 09:30", "9/14/2026 1:00 PM"), or a spreadsheet time fraction ("0.375" = 9:00).
 */
export function parseTime(raw: string): number | null {
  let v = raw.trim();
  if (!v) return null;
  if (/^0?\.\d+$/.test(v)) {
    const m = Math.round(Number(v) * 24 * 60);
    return m >= 0 && m < 24 * 60 ? m : null;
  }
  // A date followed by a time: keep the time.
  const withDate = /^(?:\d{4}-\d{1,2}-\d{1,2}[T ]|\d{1,2}\/\d{1,2}\/\d{2,4}\s+)(.+)$/.exec(v);
  if (withDate) v = withDate[1]!.trim();
  const m = /^(\d{1,2})(?::(\d{2}))?(?::(\d{2})(?:\.\d+)?)?\s*([ap])?\.?\s*m?\.?$/i.exec(v);
  if (!m) return null;
  let h = +m[1]!;
  const min = m[2] === undefined ? 0 : +m[2];
  const ampm = m[4]?.toLowerCase();
  // "9" alone is not a time; "9am" is.
  if (m[2] === undefined && !ampm) return null;
  if (min > 59) return null;
  if (ampm) {
    if (h < 1 || h > 12) return null;
    if (ampm === "a" && h === 12) h = 0;
    else if (ampm === "p" && h !== 12) h += 12;
  } else if (h > 23) return null;
  return h * 60 + min;
}

export type DurationUnit = "minutes" | "hours" | "auto";

/**
 * A duration in whole minutes. "minutes" and "hours" read a plain number in that unit; "auto"
 * reads "2:30" (hours:minutes), "150 min", "2.5 hrs", "2 h", or a plain number as minutes.
 */
export function parseDuration(raw: string, unit: DurationUnit): number | null {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  const num = (s: string) => (/^\d+(\.\d+)?$/.test(s) ? Number(s) : null);
  const whole = (n: number | null) => (n === null || n < 0 ? null : Math.round(n));
  if (unit === "minutes") return whole(num(v));
  if (unit === "hours") {
    const n = num(v);
    return n === null ? null : whole(n * 60);
  }
  const hm = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (hm) return +hm[2]! > 59 ? null : +hm[1]! * 60 + +hm[2]!;
  const withUnit = /^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes|h|hr|hrs|hour|hours)$/.exec(v);
  if (withUnit) {
    const n = Number(withUnit[1]);
    return whole(withUnit[2]!.startsWith("h") ? n * 60 : n);
  }
  return whole(num(v));
}

export type ServiceCode = { code: CptCode; modifiers: string[] } | { code: null; raw: string; modifiers: [] };

/** "97153-HM", "97155 HO", "97155:HN:95", "CPT 97156 - Family guidance", "0362t". */
export function parseServiceCode(raw: string): ServiceCode {
  const v = raw.trim().toUpperCase();
  const m = /\b(\d{5}|\d{4}T)\b/.exec(v);
  const code = m?.[1] as CptCode | undefined;
  if (!m || !code || !(CPT_CODES as readonly string[]).includes(code))
    return { code: null, raw: raw.trim().slice(0, 40), modifiers: [] };
  // Modifiers are two-character tokens (in capitals) right after the code; a word ends them.
  const rest = raw.trim().slice(m.index + code.length);
  const modifiers: string[] = [];
  for (const t of rest.split(/[\s:,-]+/).filter(Boolean)) {
    if (!/^[A-Z0-9]{2}$/.test(t) || modifiers.length >= 4) break;
    modifiers.push(t);
  }
  return { code, modifiers };
}

/**
 * Only delivered sessions are imported: a status of completed or converted (a scheduled appointment
 * turned into a rendered session), or no status column at all. Cancelled, no-show, scheduled, and
 * anything else is skipped and listed.
 */
export function statusKept(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === "" || /^(completed?|converted)\b/.test(v);
}

/**
 * Place of service: telehealth (POS 02 or 10, or the word) is remote; everything else, and a blank,
 * is in person (the app's default).
 */
export function inPersonFromLocation(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  if (/^0?2$|^10$/.test(v)) return false;
  return !/tele|virtual|remote|video/.test(v);
}

/** "9:05 AM", for messages. */
export function clock(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}
