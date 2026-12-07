/**
 * Session imports from practice-management and data-collection exports (CentralReach, Catalyst,
 * Rethink, Motivity, Theralytics, or any CSV/XLSX with a header row).
 *
 *   upload → header profile (a best guess) → the person confirms the column mapping (saved for the
 *   practice and profile) → client matching (the practice's own client ID if the file has one, else
 *   the name; always confirmed; never creates a client) → staff matching (role and staff code) →
 *   every row checked → import in one transaction → undo as a whole.
 *
 * The file is sent again with each step and never stored: not its bytes, its text, or its uploaded
 * name. The import keeps its hash, a neutral name, the confirmed mapping, and counts; each session it
 * creates keeps the import and the file's row number, so its numbers are sourced values.
 *
 * v1.0 holds synthetic clients only: imported sessions attach to existing (synthetic) clients, and
 * names in the file are never logged or written to the audit trail.
 */
import type { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { assertClientIdAccess } from "../access/clients";
import { audit, sha256 } from "../audit";
import { withOrg, type OrgCtx, type Tx } from "../db";
import { dayToDate, diffDays, toDay } from "../dates";
import { asOfToday, orgTimeZone } from "../server/as-of";
import { instantDay } from "../clock";
import { assertDemoUploadAllowed, isSessionSample, SESSION_SAMPLE_AS_OF } from "../demo";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";
import { neutralUploadName } from "../upload-names";
import { readSessionTable, type SessionTable } from "../imports/session-file";
import {
  detectProfile,
  IMPORT_FIELDS,
  mappingProblems,
  neverImported,
  profileByKey,
  PROFILE_KEYS,
  SESSION_PROFILES,
  suggestMapping,
  type ColumnMapping,
} from "../imports/session-profiles";
import {
  checkRows,
  countRows,
  matchClientByName,
  matchMemberByName,
  NO_STAFF_KEY,
  parseRows,
  rowsToImport,
  type CheckedRow,
  type ClientRef,
  type StaffChoice,
} from "../imports/session-rows";
import { SESSION_ROLES } from "./records";

// ---------------------------------------------------------------- input

const Mapping = z
  .partialRecord(z.enum(IMPORT_FIELDS), z.string().max(200))
  .transform((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v)) as ColumnMapping);
const Choice = z.object({
  role: z.enum([...SESSION_ROLES, "by_code"]),
  code: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((v) => (v ? v : null)),
});
export const ImportOptionsSchema = z.object({
  /** Started from one client's Records page: only that client's sessions. */
  clientId: z.string().uuid().nullish(),
  profile: z.enum(PROFILE_KEYS as [string, ...string[]]).nullish(),
  mapping: Mapping.nullish(),
  clientMatches: z.record(z.string().max(256), z.string().uuid().nullable()).nullish(),
  staffMatches: z.record(z.string().max(80), Choice).nullish(),
  /** Warning and duplicate rows the person ticked to import anyway. */
  include: z.array(z.number().int().min(1)).max(10_000).default([]),
});
export type ImportOptions = z.infer<typeof ImportOptionsSchema>;

/** The options sent as a JSON form field alongside the file. */
export function parseImportOptions(raw: string | undefined): ImportOptions {
  let json: unknown = {};
  if (raw)
    try {
      json = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "Expected the import options as JSON");
    }
  return ImportOptionsSchema.parse(json);
}

type Upload = { filename: string; data: Buffer };

/** The saved mapping for a profile: its columns and the staff choices confirmed last time. */
type SavedMapping = { columns: ColumnMapping; staff: Record<string, StaffChoice> };
const SavedMappingSchema = z.object({
  columns: z.record(z.string(), z.string()).default({}),
  staff: z.record(z.string(), Choice).default({}),
});

// ---------------------------------------------------------------- shared steps

function readFile(upload: Upload) {
  assertDemoUploadAllowed(upload.data);
  // Only bounded work happens before the guards in readSessionTable (size, format, zip).
  return readSessionTable(upload.filename, upload.data);
}

/** A bundled sample's dates move to the app's "today"; a real file's never do. */
function dateShiftFor(data: Buffer, asOf: string): number {
  return isSessionSample(data) ? diffDays(asOf, SESSION_SAMPLE_AS_OF) : 0;
}

async function savedMapping(tx: Tx, orgId: string, profile: string): Promise<SavedMapping | null> {
  const row = await tx.sessionImportMapping.findUnique({ where: { orgId_profile: { orgId, profile } } });
  if (!row) return null;
  const parsed = SavedMappingSchema.safeParse(row.mapping);
  return parsed.success ? (parsed.data as SavedMapping) : null;
}

async function practiceClients(tx: Tx, scopeClientId: string | null): Promise<ClientRef[]> {
  const rows = await tx.client.findMany({
    where: { isSynthetic: true, ...(scopeClientId ? { id: scopeClientId } : {}) },
    select: { id: true, firstName: true, lastName: true, preferredName: true, status: true },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
  });
  return rows;
}

type Prepared = {
  table: SessionTable;
  profileKey: string;
  detected: { key: string; matched: number };
  mapping: ColumnMapping;
  mappingFrom: "given" | "saved" | "suggested";
  problems: string[];
  saved: SavedMapping | null;
  dateShiftDays: number;
};

async function prepare(
  tx: Tx,
  ctx: OrgCtx,
  upload: Upload,
  table: SessionTable,
  o: ImportOptions,
  asOf: string,
): Promise<Prepared> {
  const det = detectProfile(table.headers);
  const profileKey = o.profile ?? det.profile.key;
  const profile = profileByKey(profileKey)!;
  const saved = await savedMapping(tx, ctx.orgId, profileKey);
  const savedCols = saved?.columns ?? null;
  const usableSaved = !!savedCols && Object.values(savedCols).every((h) => table.headers.includes(h));
  const mapping = o.mapping ?? suggestMapping(profile, table.headers, usableSaved ? savedCols : null);
  const mappingFrom = o.mapping ? "given" : usableSaved ? "saved" : "suggested";
  return {
    table,
    profileKey,
    detected: { key: det.profile.key, matched: det.matched },
    mapping,
    mappingFrom,
    problems: mappingProblems(mapping, table.headers, !!o.clientId),
    saved,
    dateShiftDays: dateShiftFor(upload.data, asOf),
  };
}

async function scopeCheck(tx: Tx, ctx: OrgCtx, clientId: string | null | undefined) {
  if (clientId) await assertClientIdAccess(tx, ctx, clientId);
}

/** Authorizations (with their codes) and existing sessions of the clients rows were matched to. */
async function rowContext(tx: Tx, clientIds: string[]) {
  const auths = await tx.authorization.findMany({
    where: { clientId: { in: clientIds } },
    include: { units: { select: { cptCode: true } } },
  });
  const existing = await tx.serviceSession.findMany({
    where: { clientId: { in: clientIds } },
    select: { clientId: true, date: true, startMinute: true, cptCode: true },
  });
  return {
    auths: auths.map((a) => ({
      id: a.id,
      clientId: a.clientId,
      startDate: toDay(a.startDate),
      endDate: toDay(a.endDate),
      codes: a.units.map((u) => u.cptCode),
    })),
    existing: existing.map((s) => ({ ...s, date: toDay(s.date) })),
  };
}

async function check(
  tx: Tx,
  p: Prepared,
  o: ImportOptions,
  clients: ClientRef[],
  asOf: string,
): Promise<{ parsed: ReturnType<typeof parseRows>; checked: CheckedRow[] | null }> {
  const parsed = parseRows(p.table, p.mapping, { dateShiftDays: p.dateShiftDays });
  if (!o.clientMatches || !o.staffMatches) return { parsed, checked: null };
  const known = new Set(clients.map((c) => c.id));
  // Only this practice's clients (RLS shows no other), and on the Records page only that client.
  const clientMatches = Object.fromEntries(
    Object.entries(o.clientMatches).map(([k, v]) => [k, v && known.has(v) ? v : v ? "unknown" : null]),
  ) as Record<string, string | null>;
  const ids = [...new Set([...(o.clientId ? [o.clientId] : []), ...Object.values(clientMatches)])].filter(
    (v): v is string => !!v && known.has(v),
  );
  const { auths, existing } = await rowContext(tx, ids);
  const checked = checkRows(parsed.rows, {
    scopeClientId: o.clientId ?? null,
    clientMatches,
    staffMatches: o.staffMatches,
    clients: new Map(clients.map((c) => [c.id, c])),
    auths,
    existing,
    asOf,
  });
  return { parsed, checked };
}

// ---------------------------------------------------------------- preview

/**
 * Everything the import screen shows for the options so far: the profile and mapping; once the
 * mapping is complete, the clients and staff to match (with suggestions); once matches are
 * confirmed, every row with its status.
 */
export async function previewSessionImport(
  ctx: OrgCtx,
  upload: Upload,
  options: unknown,
  asOf: string = asOfToday(),
) {
  requirePermission(ctx, "session:import");
  const o = ImportOptionsSchema.parse(options);
  const table = readFile(upload);
  return withOrg(ctx, async (tx) => {
    await scopeCheck(tx, ctx, o.clientId);
    const p = await prepare(tx, ctx, upload, table, o, asOf);
    const base = {
      file: {
        format: table.format,
        rows: table.rows.length,
        sample: p.dateShiftDays !== 0 || isSessionSample(upload.data),
        dateShiftDays: p.dateShiftDays,
      },
      profile: p.profileKey,
      detected: p.detected,
      profiles: SESSION_PROFILES.map((x) => ({ key: x.key, name: x.name })),
      headers: table.headers,
      ignored: table.headers
        .map((h) => ({ header: h, why: neverImported(h) }))
        .filter((x): x is { header: string; why: string } => !!x.why),
      mapping: p.mapping,
      mappingFrom: p.mappingFrom,
      problems: p.problems,
    };
    if (p.problems.length)
      return { ...base, clients: null, staff: null, clientOptions: [], rows: null, counts: null };

    const clients = await practiceClients(tx, null);
    const { parsed, checked } = await check(tx, p, o, clients, asOf);

    // Client suggestions: a saved source id first, then an exact name.
    const sourceIds = parsed.clients.filter((c) => c.sourceId).map((c) => c.sourceId!);
    const known = sourceIds.length
      ? await tx.clientSourceId.findMany({ where: { profile: p.profileKey, sourceId: { in: sourceIds } } })
      : [];
    const bySource = new Map(known.map((k) => [k.sourceId, k.clientId]));
    const clientKeys = parsed.clients.map((c) => {
      const viaId = c.sourceId ? bySource.get(c.sourceId) : undefined;
      const byName = c.name ? matchClientByName(c.name, clients) : { suggestion: null, candidates: [] };
      const suggestion = viaId ?? byName.suggestion;
      return {
        key: c.key,
        label: c.label,
        rows: c.rows.length,
        suggestion,
        via: viaId ? "client_id" : byName.suggestion ? "name" : null,
        candidates: byName.candidates,
      };
    });

    // Staff suggestions: the choice confirmed last time, else a team member's role, else the file's
    // hint. A person the file names with none of these has no suggested role (the person chooses it):
    // guessing by code would record a BCBA's 97153 as a technician's, which changes supervision.
    // Only a file with no staff column falls back to the usual role for each code.
    const members = await tx.membership.findMany({
      where: { orgId: ctx.orgId, role: { in: [...SESSION_ROLES] as Role[] } },
      select: { role: true, user: { select: { name: true } } },
    });
    const staff = parsed.staff.map((s) => {
      const savedChoice = p.saved?.staff[s.key];
      const member = s.key
        ? matchMemberByName(
            s.label,
            members.map((m) => ({ name: m.user.name, role: m.role })),
          )
        : null;
      const role = (savedChoice?.role ??
        (member && (SESSION_ROLES as readonly string[]).includes(member.role) ? member.role : null) ??
        s.roleHint ??
        (s.key === NO_STAFF_KEY ? "by_code" : null)) as StaffChoice["role"] | null;
      return {
        key: s.key,
        label: s.label,
        rows: s.rows.length,
        suggestion: { role, code: savedChoice?.code ?? null },
        member: member
          ? `${member.name.split(",")[0]} (${member.role === "BCaBA" ? "BCaBA" : member.role})`
          : null,
        saved: !!savedChoice,
      };
    });

    return {
      ...base,
      clients: clientKeys,
      staff,
      // Every active and inactive client of the practice, for the match dropdowns.
      clientOptions: clients.map((c) => ({
        id: c.id,
        name: `${c.firstName} ${c.lastName}`,
        inactive: c.status === "inactive",
      })),
      rows: checked,
      counts: checked ? countRows(checked) : null,
    };
  });
}

// ---------------------------------------------------------------- commit

/** What an imported session looked like when it was created (undo removes it only if unchanged). */
export function sessionFingerprint(s: {
  clientId: string;
  authorizationId: string | null;
  cptCode: string;
  date: string;
  startMinute: number;
  units: number;
  providerRole: string;
  providerId: string | null;
  inPerson: boolean;
}): string {
  return sha256(
    JSON.stringify([
      s.clientId,
      s.authorizationId,
      s.cptCode,
      s.date,
      s.startMinute,
      s.units,
      s.providerRole,
      s.providerId,
      s.inPerson,
    ]),
  );
}

export async function commitSessionImport(
  ctx: OrgCtx,
  upload: Upload,
  options: unknown,
  asOf: string = asOfToday(),
) {
  requirePermission(ctx, "session:import");
  const o = ImportOptionsSchema.parse(options);
  if (!o.mapping) throw new HttpError(422, "Confirm the column mapping first");
  const { clientMatches, staffMatches } = o;
  if (!clientMatches || !staffMatches) throw new HttpError(422, "Confirm the clients and staff first");
  const table = readFile(upload);
  return withOrg(ctx, async (tx) => {
    await scopeCheck(tx, ctx, o.clientId);
    const p = await prepare(tx, ctx, upload, table, o, asOf);
    if (p.problems.length) throw new HttpError(422, "The column mapping is not complete", p.problems);
    const clients = await practiceClients(tx, null);
    const { parsed, checked } = await check(tx, p, o, clients, asOf);
    const all = checked!;
    const chosen = rowsToImport(all, o.include);
    if (!chosen.length) throw new HttpError(422, "No rows to import");
    const counts = countRows(all);
    const imp = await tx.sessionImport.create({
      data: {
        orgId: ctx.orgId,
        clientId: o.clientId ?? null,
        profile: p.profileKey,
        filename: neutralUploadName("Session export", upload.filename),
        fileSha256: sha256(upload.data),
        format: table.format,
        mapping: p.mapping as Prisma.InputJsonValue,
        rowCount: all.length,
        createdCount: chosen.length,
        duplicateCount: counts.duplicate,
        skippedCount: counts.skipped + counts.unmatched,
        errorCount: counts.error,
        clientIds: [...new Set(chosen.map((c) => c.clientId!))],
        dateShiftDays: p.dateShiftDays,
        createdById: ctx.userId,
      },
      select: { id: true },
    });
    const data = chosen.map((c) => {
      const s = {
        clientId: c.clientId!,
        authorizationId: c.authorizationId,
        cptCode: c.cptCode!,
        date: c.date!,
        startMinute: c.startMinute!,
        units: c.units!,
        providerRole: c.providerRole!,
        providerId: c.providerId,
        inPerson: c.inPerson,
      };
      return {
        ...s,
        orgId: ctx.orgId,
        date: dayToDate(s.date),
        providerRole: s.providerRole as Role,
        importId: imp.id,
        sourceRow: c.row,
        importFingerprint: sessionFingerprint(s),
      };
    });
    // createManyAndReturn gives the ids, so the automatic audit row names every session created.
    const created = await tx.serviceSession.createManyAndReturn({ data, select: { id: true } });

    // Remember the mapping and staff choices for this profile.
    const staffSaved = Object.fromEntries(Object.entries(staffMatches).filter(([k]) => k !== "")) as Record<
      string,
      StaffChoice
    >;
    const mapping = {
      columns: p.mapping,
      staff: { ...(p.saved?.staff ?? {}), ...staffSaved },
    } as unknown as Prisma.InputJsonValue;
    await tx.sessionImportMapping.upsert({
      where: { orgId_profile: { orgId: ctx.orgId, profile: p.profileKey } },
      create: { orgId: ctx.orgId, profile: p.profileKey, mapping, updatedBy: ctx.userId },
      update: { mapping, updatedBy: ctx.userId },
    });
    // Remember confirmed client ids (the practice's own) for the next import.
    const usedKeys = new Set(chosen.map((c) => c.clientKey));
    for (const c of parsed.clients) {
      const clientId = clientMatches[c.key];
      if (!c.sourceId || !clientId || !usedKeys.has(c.key)) continue;
      await tx.clientSourceId.upsert({
        where: { orgId_profile_sourceId: { orgId: ctx.orgId, profile: p.profileKey, sourceId: c.sourceId } },
        create: { orgId: ctx.orgId, clientId, profile: p.profileKey, sourceId: c.sourceId },
        update: { clientId },
      });
    }
    await audit(tx, {
      action: "session_import:commit",
      entityType: "SessionImport",
      entityId: imp.id,
      meta: {
        profile: p.profileKey,
        format: table.format,
        scoped: !!o.clientId,
        rows: all.length,
        created: created.length,
        duplicates: counts.duplicate,
        skipped: counts.skipped + counts.unmatched,
        errors: counts.error,
        includedAnyway: chosen.filter((c) => c.status !== "ready").length,
        sampleDateShiftDays: p.dateShiftDays,
      },
    });
    // The month to open: the scoped client's latest imported month, else the latest overall.
    const months = chosen
      .filter((c) => !o.clientId || c.clientId === o.clientId)
      .map((c) => c.date!.slice(0, 7))
      .sort();
    return { importId: imp.id, created: created.length, month: months.at(-1) ?? null };
  });
}

// ---------------------------------------------------------------- undo and history

/**
 * Undo an import as a whole: its sessions are removed if they are unchanged since the import and
 * their client is active (an inactive client's records are kept). The import stays, marked undone.
 */
export async function undoSessionImport(ctx: OrgCtx, importId: string) {
  requirePermission(ctx, "session:import");
  return withOrg(ctx, async (tx) => {
    const imp = await tx.sessionImport.findUnique({ where: { id: importId } });
    if (!imp) throw new HttpError(404, "Not found");
    if (imp.clientId) await assertClientIdAccess(tx, ctx, imp.clientId);
    if (imp.status === "undone") throw new HttpError(409, "This import was already undone");
    const sessions = await tx.serviceSession.findMany({
      where: { importId },
      include: { client: { select: { status: true } } },
    });
    const remove: string[] = [];
    let changed = 0;
    let inactive = 0;
    for (const s of sessions) {
      const now = sessionFingerprint({ ...s, date: toDay(s.date) });
      if (s.importFingerprint !== now) changed++;
      else if (s.client.status === "inactive") inactive++;
      else remove.push(s.id);
    }
    if (remove.length) await tx.serviceSession.deleteMany({ where: { id: { in: remove }, importId } });
    await tx.sessionImport.update({
      where: { id: importId },
      data: {
        status: "undone",
        undoneById: ctx.userId,
        undoneAt: new Date(),
        keptOnUndo: changed + inactive,
      },
    });
    await audit(tx, {
      action: "session_import:undo",
      entityType: "SessionImport",
      entityId: importId,
      meta: {
        removed: remove.length,
        keptChanged: changed,
        keptInactive: inactive,
        sessionIds: remove.slice(0, 500),
      },
    });
    return { removed: remove.length, keptChanged: changed, keptInactive: inactive };
  });
}

/** Recent imports: the practice's, or those that created sessions for one client. */
export async function sessionImports(ctx: OrgCtx, opts: { clientId?: string } = {}) {
  requirePermission(ctx, "session:import");
  return withOrg(ctx, async (tx) => {
    if (opts.clientId) await assertClientIdAccess(tx, ctx, opts.clientId);
    const rows = await tx.sessionImport.findMany({
      where: opts.clientId
        ? { OR: [{ clientId: opts.clientId }, { clientIds: { has: opts.clientId } }] }
        : {},
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { _count: { select: { sessions: true } } },
    });
    const userIds = [
      ...new Set(rows.flatMap((r) => [r.createdById, r.undoneById]).filter((x): x is string => !!x)),
    ];
    const people = userIds.length
      ? await tx.membership.findMany({
          where: { orgId: ctx.orgId, userId: { in: userIds } },
          select: { userId: true, user: { select: { name: true } } },
        })
      : [];
    const nameOf = new Map(people.map((p) => [p.userId, p.user.name]));
    // On one client's page: how many of that client's sessions each import still has.
    const mine = opts.clientId
      ? await tx.serviceSession.groupBy({
          by: ["importId"],
          where: { clientId: opts.clientId, importId: { in: rows.map((r) => r.id) } },
          _count: { _all: true },
        })
      : [];
    const mineOf = new Map(mine.map((m) => [m.importId, m._count._all]));
    // Days in the practice's time zone (and on the demo calendar when it is pinned), like every page.
    const timeZone = await orgTimeZone(tx, ctx.orgId);
    return rows.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      createdDay: instantDay(r.createdAt, timeZone),
      undoneDay: r.undoneAt ? instantDay(r.undoneAt, timeZone) : null,
      /** On a client's page: this client's sessions from the import still recorded. */
      clientRemaining: opts.clientId ? (mineOf.get(r.id) ?? 0) : null,
      profile: profileByKey(r.profile)?.name ?? r.profile,
      filename: r.filename,
      status: r.status,
      scoped: !!r.clientId,
      rowCount: r.rowCount,
      createdCount: r.createdCount,
      duplicateCount: r.duplicateCount,
      skippedCount: r.skippedCount,
      errorCount: r.errorCount,
      remaining: r._count.sessions,
      keptOnUndo: r.keptOnUndo,
      by: r.createdById ? (nameOf.get(r.createdById) ?? null) : null,
      undoneAt: r.undoneAt?.toISOString() ?? null,
      undoneBy: r.undoneById ? (nameOf.get(r.undoneById) ?? null) : null,
    }));
  });
}

/** The client a Records-page import is for: its name and status (for the page heading and banner). */
export async function importClient(ctx: OrgCtx, clientId: string) {
  requirePermission(ctx, "session:import");
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const c = await tx.client.findUnique({
      where: { id: clientId },
      select: {
        firstName: true,
        lastName: true,
        status: true,
        inactiveSince: true,
        inactiveReason: true,
        inactiveNote: true,
      },
    });
    if (!c) throw new HttpError(404, "Not found");
    return c;
  });
}
