/**
 * From a session export's table to rows the person reviews: read each row through the confirmed
 * column mapping, group rows by client and by staff for matching, then check every row (dates,
 * times, units against the duration, authorization, provider role, duplicates). Pure functions:
 * the service (src/lib/services/session-imports.ts) supplies the practice's clients,
 * authorizations, and existing sessions.
 */
import { addDays, type Day } from "../dates";
import { CPT_CODES, CPT_PROVIDER_ROLES, SESSION_ROLES } from "../services/records";
import { DIRECT_CODE } from "../supervision";
import type { ColumnMapping, ImportField } from "./session-profiles";
import type { SessionTable } from "./session-file";
import {
  clock,
  durationMinutes,
  inPersonFromLocation,
  parseDay,
  parseDuration,
  parseServiceCode,
  parseTime,
  statusKept,
  unitsFromMinutes,
  hasZoneOffset,
} from "./session-units";

type Cpt = (typeof CPT_CODES)[number];
export type SessionRole = (typeof SESSION_ROLES)[number];

// ---------------------------------------------------------------- duplicates

export type SessionKeyParts = { clientId: string; date: string; startMinute: number; cptCode: string };

/** The same session: same client, date, start time, and code. */
export const duplicateKey = (s: SessionKeyParts) => `${s.clientId}|${s.date}|${s.startMinute}|${s.cptCode}`;

/** Rows that repeat an existing session, or an earlier row of the same file. */
export function findDuplicates(
  rows: (SessionKeyParts & { row: number })[],
  existing: SessionKeyParts[],
): Map<number, { existing: true } | { existing: false; ofRow: number }> {
  const have = new Set(existing.map(duplicateKey));
  const firstRow = new Map<string, number>();
  const out = new Map<number, { existing: true } | { existing: false; ofRow: number }>();
  for (const r of rows) {
    const k = duplicateKey(r);
    if (have.has(k)) out.set(r.row, { existing: true });
    else if (firstRow.has(k)) out.set(r.row, { existing: false, ofRow: firstRow.get(k)! });
    else firstRow.set(k, r.row);
  }
  return out;
}

// ---------------------------------------------------------------- reading rows

export type ParsedRow = {
  row: number;
  clientKey: string | null;
  staffKey: string;
  statusText: string;
  kept: boolean;
  date: Day | null;
  startMinute: number | null;
  minutes: number | null;
  /** Where the minutes came from. */
  minutesFrom: "start_end" | "duration" | null;
  fileUnits: number | null;
  code: Cpt | null;
  codeText: string;
  modifiers: string[];
  inPerson: boolean;
  credential: string;
  problems: string[];
};

export type ClientKey = {
  key: string;
  /** As the file shows it (a name, an ID, or both). */
  label: string;
  name: string | null;
  sourceId: string | null;
  rows: number[];
};
export type StaffKey = { key: string; label: string; rows: number[]; roleHint: SessionRole | null };

const nameTokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s,'-]/g, " ")
    .split(/[\s,]+/)
    .map((t) => t.replace(/^['-]+|['-]+$/g, ""))
    .filter(Boolean);

/** "Testchild, Alpha" and "Alpha Testchild" are the same key. */
export const nameKey = (s: string) => [...nameTokens(s)].sort().join(" ");

/** Role from a credential column or a level-of-provider modifier; a hint the person confirms. */
export function roleHint(credential: string, modifiers: string[]): SessionRole | null {
  const c = credential.trim().toUpperCase();
  if (/\bBCABA\b/.test(c)) return "BCaBA";
  if (/\b(BCBA(-D)?|LBA|BCBA-D)\b/.test(c)) return "BCBA";
  if (/\b(RBT|BT|TECH|TECHNICIAN|BEHAVIOR TECHNICIAN)\b/.test(c)) return "RBT";
  if (modifiers.includes("HO") || modifiers.includes("HP")) return "BCBA";
  if (modifiers.includes("HN")) return "BCaBA";
  if (modifiers.includes("HM")) return "RBT";
  return null;
}

/** Staff column missing: one entry for the whole file. */
export const NO_STAFF_KEY = "";

export function parseRows(
  table: SessionTable,
  mapping: ColumnMapping,
  opts: { dateShiftDays?: number } = {},
): { rows: ParsedRow[]; clients: ClientKey[]; staff: StaffKey[] } {
  const col = (f: ImportField) => (mapping[f] ? table.headers.indexOf(mapping[f]!) : -1);
  const idx = Object.fromEntries((Object.keys(mapping) as ImportField[]).map((f) => [f, col(f)])) as Partial<
    Record<ImportField, number>
  >;
  const get = (cells: string[], f: ImportField) => {
    const i = idx[f];
    return i === undefined || i < 0 ? "" : (cells[i] ?? "").trim();
  };
  const clients = new Map<string, ClientKey>();
  const staff = new Map<string, StaffKey>();
  const rows: ParsedRow[] = table.rows.map(({ row, cells }) => {
    const problems: string[] = [];
    // Client: the practice's own ID when there is one, else the name.
    const sourceId = get(cells, "clientId").slice(0, 64) || null;
    const name =
      get(cells, "clientName") ||
      [get(cells, "clientFirstName"), get(cells, "clientLastName")].filter(Boolean).join(" ") ||
      null;
    let clientKey: string | null = null;
    const hasClientColumn = !!(mapping.clientId || mapping.clientName || mapping.clientFirstName);
    if (!hasClientColumn) clientKey = "scope";
    else if (sourceId) clientKey = `id:${sourceId}`;
    // The key travels back from the browser (ImportOptionsSchema caps it): a very long name is cut.
    else if (name && nameKey(name.slice(0, 200))) clientKey = `name:${nameKey(name.slice(0, 200))}`;
    else problems.push("No client on this row");
    if (clientKey && clientKey !== "scope") {
      const k = clients.get(clientKey) ?? {
        key: clientKey,
        label: sourceId && name ? `${name} (${sourceId})` : (name ?? sourceId ?? ""),
        name,
        sourceId,
        rows: [],
      };
      k.rows.push(row);
      clients.set(clientKey, k);
    }

    const statusText = get(cells, "status");
    const kept = statusKept(statusText);

    // Date (a bundled sample's dates are moved to the practice's dataset date).
    const dateText = get(cells, "date");
    let date = parseDay(dateText);
    if (!dateText) problems.push("No date of service");
    else if (!date && hasZoneOffset(dateText))
      problems.push(
        `"${dateText}" is a time in another time zone (such as UTC), so its day may be wrong here. Export dates in the practice's own time.`,
      );
    else if (!date)
      problems.push(`"${dateText}" is not a date this import reads (use YYYY-MM-DD or M/D/YYYY)`);
    if (date && opts.dateShiftDays) date = addDays(date, opts.dateShiftDays);

    // Start time: its own column, or the time part of the date column.
    const startText = get(cells, "start");
    const startMinute = startText ? parseTime(startText) : null;
    if (!startText) problems.push("No start time");
    else if (startMinute === null) problems.push(`"${startText}" is not a time`);
    else if (startMinute > 24 * 60 - 15) problems.push("A session cannot start after 11:45 PM");

    // Minutes: start to end, else a duration column.
    let minutes: number | null = null;
    let minutesFrom: ParsedRow["minutesFrom"] = null;
    const endText = get(cells, "end");
    if (endText) {
      const end = parseTime(endText);
      if (end === null) problems.push(`"${endText}" is not a time`);
      else if (startMinute !== null) {
        minutes = durationMinutes(startMinute, end);
        if (minutes === null) problems.push(`Ends (${clock(end)}) before it starts (${clock(startMinute)})`);
        else minutesFrom = "start_end";
      }
    }
    if (minutes === null && !endText) {
      const d =
        (mapping.minutes && { text: get(cells, "minutes"), unit: "minutes" as const }) ||
        (mapping.hours && { text: get(cells, "hours"), unit: "hours" as const }) ||
        (mapping.duration && { text: get(cells, "duration"), unit: "auto" as const }) ||
        null;
      if (d?.text) {
        minutes = parseDuration(d.text, d.unit);
        if (minutes === null) problems.push(`"${d.text}" is not a duration`);
        else minutesFrom = "duration";
      }
    }

    const unitsText = get(cells, "units");
    let fileUnits: number | null = null;
    if (unitsText) {
      if (/^\d+(\.0+)?$/.test(unitsText)) fileUnits = Number(unitsText);
      else problems.push(`Units "${unitsText}" must be a whole number`);
    }

    const codeText = get(cells, "serviceCode");
    const sc = parseServiceCode(codeText);
    const modifiers = [
      ...sc.modifiers,
      ...get(cells, "modifiers")
        .toUpperCase()
        .split(/[\s,:;-]+/)
        .filter((m) => /^[A-Z0-9]{2}$/.test(m)),
    ];
    if (!codeText) problems.push("No service code");
    else if (!sc.code) problems.push(`"${sc.raw}" is not one of the ABA codes this app records`);

    const credential = get(cells, "credential");
    const providerText = get(cells, "provider").slice(0, 80);
    const staffKey = mapping.provider ? nameKey(providerText) : NO_STAFF_KEY;
    if (mapping.provider && !staffKey) problems.push("No staff member on this row");
    else {
      const s = staff.get(staffKey) ?? {
        key: staffKey,
        label: mapping.provider ? providerText : "Staff not in the file",
        rows: [],
        roleHint: null,
      };
      s.rows.push(row);
      s.roleHint ??= roleHint(credential, modifiers);
      staff.set(staffKey, s);
    }

    return {
      row,
      clientKey,
      staffKey,
      statusText,
      kept,
      date,
      startMinute,
      minutes,
      minutesFrom,
      fileUnits,
      code: sc.code,
      codeText,
      modifiers,
      inPerson: inPersonFromLocation(get(cells, "location")),
      credential,
      problems,
    };
  });
  return { rows, clients: [...clients.values()], staff: [...staff.values()] };
}

// ---------------------------------------------------------------- matching

export type ClientRef = {
  id: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  status: string;
};

/** A client whose first (or preferred) and last name are exactly the file's name, plus near candidates. */
export function matchClientByName(
  name: string,
  clients: ClientRef[],
): { suggestion: string | null; candidates: string[] } {
  const key = nameKey(name);
  const tokens = new Set(nameTokens(name));
  const exact = clients.filter(
    (c) =>
      nameKey(`${c.firstName} ${c.lastName}`) === key ||
      (c.preferredName && nameKey(`${c.preferredName} ${c.lastName}`) === key),
  );
  const near = clients.filter(
    (c) =>
      !exact.includes(c) && (tokens.has(c.lastName.toLowerCase()) || tokens.has(c.firstName.toLowerCase())),
  );
  return {
    suggestion: exact.length === 1 ? exact[0]!.id : null,
    candidates: [...exact, ...near].map((c) => c.id),
  };
}

/** Credentials and degrees after a staff name ("Riley Sample, RBT"), left out when matching. */
const CREDENTIAL_TOKENS = new Set([
  "rbt",
  "bcba",
  "bcaba",
  "bcba-d",
  "lba",
  "bt",
  "ma",
  "ms",
  "med",
  "phd",
  "psyd",
]);
const staffKey = (s: string) =>
  nameTokens(s)
    .filter((t) => !CREDENTIAL_TOKENS.has(t))
    .sort()
    .join(" ");

/** A team member whose name matches the file's staff name (credentials ignored, either name order). */
export function matchMemberByName<T extends { name: string }>(label: string, members: T[]): T | null {
  const key = staffKey(label);
  if (!key) return null;
  const hits = members.filter((m) => staffKey(m.name) === key);
  return hits.length === 1 ? hits[0]! : null;
}

// ---------------------------------------------------------------- checking rows

/** The role and opaque staff code a file's staff member is recorded as; "by_code" uses each code's usual role. */
export type StaffChoice = { role: SessionRole | "by_code"; code: string | null };

export const STAFF_CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/;

/** The usual role for a code when the file has no staff: a technician where one may deliver it, else a BCBA. */
export const defaultRoleFor = (code: Cpt): SessionRole =>
  CPT_PROVIDER_ROLES[code].includes("RBT") ? "RBT" : "BCBA";

/** A staff code naming a different role (e.g. "BCBA-Q" for an RBT) is a mix-up. */
export function staffCodeProblem(code: string, role: SessionRole): string | null {
  if (!STAFF_CODE.test(code)) return `Staff code "${code}" must be a short code such as RBT-A (no names)`;
  const prefix = /^(BCBA|BCABA|RBT)(-|$)/i.exec(code)?.[1]?.toUpperCase();
  if (prefix && prefix !== role.toUpperCase())
    return `Staff code ${code} looks like a ${prefix === "BCABA" ? "BCaBA" : prefix} code, but the role is ${role}`;
  return null;
}

export type AuthRef = {
  id: string;
  clientId: string;
  startDate: Day;
  endDate: Day;
  codes: string[];
};

export type RowStatus = "ready" | "warning" | "duplicate" | "skipped" | "unmatched" | "error";

export type CheckedRow = {
  row: number;
  status: RowStatus;
  messages: string[];
  clientKey: string | null;
  clientId: string | null;
  date: Day | null;
  startMinute: number | null;
  cptCode: Cpt | null;
  units: number | null;
  /** "file" (the file's billed units) or "duration" (from the minutes, 15-minute rule). */
  unitsFrom: "file" | "duration" | null;
  minutes: number | null;
  providerRole: SessionRole | null;
  providerId: string | null;
  inPerson: boolean;
  authorizationId: string | null;
};

export type CheckContext = {
  /** Records-page import: only this client's rows are imported. */
  scopeClientId: string | null;
  /** Confirmed client per client key; null = do not import. A key without an entry is unmatched. */
  clientMatches: Record<string, string | null>;
  staffMatches: Record<string, StaffChoice>;
  clients: Map<string, ClientRef>;
  auths: AuthRef[];
  existing: SessionKeyParts[];
  asOf: Day;
};

export function checkRows(rows: ParsedRow[], ctx: CheckContext): CheckedRow[] {
  const checked: CheckedRow[] = rows.map((r) => {
    const messages = [...r.problems];
    const base: CheckedRow = {
      row: r.row,
      status: "error",
      messages,
      clientKey: r.clientKey,
      clientId: null,
      date: r.date,
      startMinute: r.startMinute,
      cptCode: r.code,
      units: null,
      unitsFrom: null,
      minutes: r.minutes,
      providerRole: null,
      providerId: null,
      inPerson: r.inPerson,
      authorizationId: null,
    };
    if (!r.kept)
      return {
        ...base,
        status: "skipped",
        messages: [`Status "${r.statusText}": only completed or converted sessions are imported`],
      };

    // Client.
    let clientId: string | null = null;
    if (r.clientKey === "scope") clientId = ctx.scopeClientId;
    else if (r.clientKey) {
      if (!(r.clientKey in ctx.clientMatches))
        return { ...base, status: "unmatched", messages: ["Client not matched yet"] };
      clientId = ctx.clientMatches[r.clientKey] ?? null;
      if (!clientId)
        return {
          ...base,
          status: "skipped",
          messages: [ctx.scopeClientId ? "Another client's session" : "Client set to not import"],
        };
    }
    if (clientId && ctx.scopeClientId && clientId !== ctx.scopeClientId)
      return {
        ...base,
        clientId,
        status: "skipped",
        messages: [
          "Another client's session (use Import sessions on the Clients page for a practice-wide file)",
        ],
      };
    const client = clientId ? ctx.clients.get(clientId) : undefined;
    if (clientId && !client) messages.push("That client is not in this practice");
    if (client?.status === "inactive")
      messages.push("The client is inactive: sessions wait until the client is active again");
    base.clientId = client ? clientId : null;

    // Units: the file's billed units, else from the minutes.
    const warnings: string[] = [];
    let units: number | null = null;
    if (r.fileUnits !== null) {
      units = r.fileUnits;
      base.unitsFrom = "file";
      if (r.minutes !== null) {
        const expected = unitsFromMinutes(r.minutes);
        if (expected !== units)
          warnings.push(
            `${units} billed ${units === 1 ? "unit" : "units"} for ${r.minutes} minutes (15-minute units give ${expected})`,
          );
      }
    } else if (r.minutes !== null) {
      units = unitsFromMinutes(r.minutes);
      base.unitsFrom = "duration";
      if (units === 0)
        messages.push(`${r.minutes} minutes is under one unit (8 minutes or more makes a unit)`);
    } else if (!r.problems.some((p) => /time|duration/i.test(p)))
      messages.push("No units and no end time or duration to count them from");
    if (units !== null && units > 48)
      messages.push(`${units} units is more than one session can hold (48 max)`);
    if (units === 0 && r.fileUnits === 0) messages.push("0 units");
    base.units = units;

    // Date.
    if (r.date && r.date > ctx.asOf) messages.push(`The date ${r.date} is in the future`);

    // Staff.
    const choice = ctx.staffMatches[r.staffKey];
    if (!choice) messages.push("Staff not confirmed yet");
    else if (r.code) {
      const role = choice.role === "by_code" ? defaultRoleFor(r.code) : choice.role;
      const allowed = CPT_PROVIDER_ROLES[r.code];
      if (!allowed.includes(role))
        messages.push(`${r.code} must be delivered by a ${allowed.join(" or ")}, not by an ${role}`);
      const p = choice.code ? staffCodeProblem(choice.code, role) : null;
      if (p) messages.push(p);
      // Supervision is counted per technician by staff code: a 97153 without one would be merged with
      // every other uncoded technician's hours (manual entry always asks for the code).
      else if (!choice.code && r.code === DIRECT_CODE)
        messages.push(
          "Give this staff member a staff code (such as RBT-A): supervision is counted per technician",
        );
      base.providerRole = role;
      base.providerId = choice.code || null;
    }

    // Authorization covering the date and approving the code.
    if (base.clientId && r.date && r.code) {
      const auth = ctx.auths
        .filter((a) => a.clientId === base.clientId && a.startDate <= r.date! && a.endDate >= r.date!)
        .filter((a) => a.codes.includes(r.code!))
        .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
      if (!auth) messages.push(`No authorization for ${r.code} covers ${r.date}`);
      else base.authorizationId = auth.id;
    }

    if (messages.length) return { ...base, status: "error", messages };
    return { ...base, status: warnings.length ? "warning" : "ready", messages: warnings };
  });

  // Duplicates among rows that could be imported.
  const candidates = checked.filter(
    (c): c is CheckedRow & { clientId: string; date: Day; startMinute: number; cptCode: Cpt } =>
      (c.status === "ready" || c.status === "warning") &&
      !!c.clientId &&
      !!c.date &&
      c.startMinute !== null &&
      !!c.cptCode,
  );
  const dups = findDuplicates(
    candidates.map((c) => ({
      row: c.row,
      clientId: c.clientId,
      date: c.date,
      startMinute: c.startMinute,
      cptCode: c.cptCode,
    })),
    ctx.existing,
  );
  for (const c of checked) {
    const d = dups.get(c.row);
    if (!d) continue;
    c.status = "duplicate";
    c.messages = [
      d.existing
        ? `Already recorded: a ${c.cptCode} session for this client on ${c.date} at ${clock(c.startMinute!)}`
        : `Repeats row ${d.ofRow} (same client, date, start time and code)`,
      ...c.messages,
    ];
  }
  return checked;
}

/** Rows to create: ready ones, plus warning and duplicate rows the person ticked. Never errors. */
export function rowsToImport(checked: CheckedRow[], include: number[]): CheckedRow[] {
  const ticked = new Set(include);
  return checked.filter(
    (c) =>
      c.status === "ready" || ((c.status === "warning" || c.status === "duplicate") && ticked.has(c.row)),
  );
}

export type ImportCounts = Record<RowStatus, number>;
export function countRows(checked: CheckedRow[]): ImportCounts {
  const out: ImportCounts = { ready: 0, warning: 0, duplicate: 0, skipped: 0, unmatched: 0, error: 0 };
  for (const c of checked) out[c.status]++;
  return out;
}
