import { PrismaClient, type Prisma, type Role } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Tenant-scoped database access.
 *
 * All client data is read and written through withOrg(), which opens a
 * transaction, sets app.current_org / app.current_user / app.current_role (consumed by
 * the RLS policies), and records an audit row for every operation on a client-data
 * model. Outside withOrg() the RLS policies return no org-scoped rows at all.
 */

export type PracticePlan = "solo" | "organization";

/**
 * An admin viewing the app as another member, read only (src/lib/auth/view-as.ts). The context's
 * userId, role and isAdmin are then the viewed member's, so every scope rule (which clients, which
 * fields, which menus) is theirs; the actor is the admin, who every audit row names.
 */
export type ViewAs = {
  actorUserId: string;
  actorRole: Role;
  /** Display only. */
  targetName: string;
  startedAt: Date;
  endsAt: Date;
};

export type OrgCtx = {
  orgId: string;
  userId: string | null;
  role: Role | null;
  /** The admin add-on on this membership (src/lib/permissions.ts ADMIN_ACTIONS). */
  isAdmin?: boolean;
  /** The practice's plan, as read at sign-in for this request. Services re-read it where it decides. */
  plan?: PracticePlan;
  /** Set while an admin views as this member: everything is read only. */
  viewAs?: ViewAs;
  /** Yoma staff curating the payor rule library (not an org role). For display; services re-check it. */
  isPlatformCurator?: boolean;
};

/** The person acting: the admin while viewing as someone, otherwise the signed-in user. */
export function actorId(ctx: OrgCtx | undefined | null): string | null {
  return ctx?.viewAs?.actorUserId ?? ctx?.userId ?? null;
}

/** What every audit row adds while an admin views as someone: whose view it was. */
export function viewAsMeta(ctx: OrgCtx | undefined | null): Record<string, string | boolean> {
  if (ctx?.viewAs)
    return { viewedAs: ctx.userId ?? "", viewedAsRole: ctx.role ?? "", actorRole: ctx.viewAs.actorRole };
  return {};
}

type PendingAudit = { action: string; entityType: string; ids: string[]; count: number };
/** An explicit audit() row held back while viewing as someone (that transaction is read only). */
export type HeldAudit = {
  action: string;
  entityType: string;
  entityId: string | null;
  meta: unknown;
  orgId: string | null;
  userId: string | null;
};
type Store = { ctx: OrgCtx; events: PendingAudit[]; held: HeldAudit[] };
const als = new AsyncLocalStorage<Store>();

/** Models holding client data. Every read and write of these is audited. */
export const AUDITED_MODELS = new Set([
  "Client",
  "Diagnosis",
  "ClientPayor",
  "BenefitsCheck",
  "Attachment",
  "Authorization",
  "AuthorizationUnit",
  "ServiceSession",
  // Session imports and the practice's own client ids from other systems.
  "SessionImport",
  "ClientSourceId",
  "Intake",
  "VbmappImport",
  "VbmappAdministration",
  "MilestoneScore",
  "Assessment",
  "AssessmentScore",
  "AssessmentItemScore",
  "AssessmentImport",
  "Goal",
  "GoalDataPoint",
  "GoalPhaseChange",
  "Plan",
  "PlanSection",
  "PlanSectionRevision",
  "PayorLetter",
  "Packet",
  "PacketExport",
  "RecordRequest",
  "RecordExport",
  // Who is on which client's care team (it decides who may see the client).
  "ClientAssignment",
  // Free text from the practice about a rule; audited like client data in case a note slips through.
  "RuleReport",
]);

const READ_OPS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

/** Ids kept per audit row; a larger read also records its full row count, and the extra ids go to more rows. */
export const AUDIT_IDS_PER_ROW = 200;

/** Rows affected: a list's length, or `{count}` from createMany/updateMany/deleteMany. */
function rowCount(result: unknown): number {
  if (result && typeof result === "object" && typeof (result as { count?: unknown }).count === "number")
    return (result as { count: number }).count;
  return result ? 1 : 0;
}

function collectIds(args: unknown, result: unknown): string[] {
  const ids: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string") ids.push(v);
  };
  const where = (args as { where?: { id?: unknown } } | undefined)?.where;
  if (where && typeof where.id === "string") push(where.id);
  if (Array.isArray(result)) for (const r of result) push((r as { id?: unknown })?.id);
  else if (result && typeof result === "object") push((result as { id?: unknown }).id);
  return [...new Set(ids)];
}

function createClient(url?: string) {
  // Minimal error format: Prisma errors must not carry query values into logs.
  const base = new PrismaClient({ ...(url ? { datasourceUrl: url } : {}), errorFormat: "minimal" });
  return base.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const store = als.getStore();
          const record = (result: unknown) => {
            if (!store || !AUDITED_MODELS.has(model)) return;
            const kind = READ_OPS.has(operation) ? "read" : "write";
            const ids = collectIds(args, result);
            store.events.push({
              action: `${kind}:${operation}`,
              entityType: model,
              ids,
              count: Array.isArray(result) ? result.length : rowCount(result),
            });
          };
          let result: unknown;
          try {
            result = await query(args);
          } catch (e) {
            // A miss (findUniqueOrThrow on another org's id) is still an access attempt: record the id asked for.
            record(undefined);
            throw e;
          }
          record(result);
          return result;
        },
      },
    },
  });
}

export type Db = ReturnType<typeof createClient>;
export type Tx = Omit<Db, "$transaction" | "$connect" | "$disconnect" | "$on" | "$extends">;

const g = globalThis as unknown as { __abaDb?: Db; __abaDbUrl?: string };

export function db(): Db {
  const url = process.env.DATABASE_URL;
  if (!g.__abaDb || g.__abaDbUrl !== url) {
    g.__abaDb = createClient(url);
    g.__abaDbUrl = url;
  }
  return g.__abaDb;
}

/**
 * Run fn with RLS scoped to ctx.orgId. Audit rows for data access are written in the same
 * transaction. If fn fails, the transaction rolls back, so the reads and attempted writes it made
 * are written again in a transaction of their own (marked rolledBack): a refused or failed request
 * still leaves its trail.
 */
export async function withOrg<T>(ctx: OrgCtx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (ctx.viewAs) return withOrgReadOnly(ctx, fn);
  const store: Store = { ctx, events: [], held: [] };
  try {
    return await db().$transaction(
      async (tx) => {
        await setScope(tx as Tx, ctx);
        // Awaited inside the store's context: Prisma queries are lazy and run when awaited, so a bare
        // `tx.model.findUnique(...)` returned by fn would otherwise run outside it, unaudited.
        const result = await als.run(store, async () => await fn(tx as Tx));
        await flushAudit(tx as Tx, store, false);
        return result;
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
  } catch (e) {
    if (store.events.length)
      await db()
        .$transaction(async (tx) => {
          await setScope(tx as Tx, ctx);
          await flushAudit(tx as Tx, store, true);
        })
        .catch(() => undefined);
    throw e;
  }
}

/**
 * withOrg() while an admin views as someone: the work runs in a READ ONLY transaction, so the
 * database itself refuses any write (the API layer refuses mutating requests first), and its audit
 * rows (automatic and explicit) are written afterwards in a transaction of their own, under the
 * admin's name. A failed read still leaves its trail.
 */
async function withOrgReadOnly<T>(ctx: OrgCtx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const store: Store = { ctx, events: [], held: [] };
  const writeTrail = async (rolledBack: boolean) => {
    if (!store.events.length && !store.held.length) return;
    await db().$transaction(async (tx) => {
      await setScope(tx as Tx, ctx, { auditOnly: true });
      await flushAudit(tx as Tx, store, rolledBack);
    });
  };
  try {
    const result = await db().$transaction(
      async (tx) => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        await setScope(tx as Tx, ctx);
        return await als.run(store, async () => await fn(tx as Tx));
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
    await writeTrail(false);
    return result;
  } catch (e) {
    await writeTrail(true).catch(() => undefined);
    throw e;
  }
}

/** Holds an explicit audit row for the trail of a read-only (view-as) transaction. False outside one. */
export function holdAudit(row: HeldAudit): boolean {
  const store = als.getStore();
  if (!store?.ctx.viewAs) return false;
  store.held.push(row);
  return true;
}

/**
 * The role the RLS policies see (app.current_role): the session's role, or SYSTEM for work with no
 * user and no role (the seed, scheduled jobs), which sees every client of the org. A user without a
 * role sees no client (the client_access policies in the client_assignments migration).
 */
export function scopeRole(ctx: OrgCtx): string {
  if (ctx.role) return ctx.role;
  return ctx.userId ? "" : "SYSTEM";
}

/**
 * app.current_user is the person acting (the admin while viewing as someone); app.scope_user is the
 * member whose client scope the reads use (the viewed member then, else the same person). The audit
 * trail of a view-as request is written with the admin's own scope.
 */
async function setScope(tx: Tx, ctx: OrgCtx, opts: { auditOnly?: boolean } = {}) {
  const actor = actorId(ctx) ?? "";
  const scopeUser = opts.auditOnly ? actor : (ctx.userId ?? "");
  const role = opts.auditOnly && ctx.viewAs ? ctx.viewAs.actorRole : scopeRole(ctx);
  await tx.$queryRaw`SELECT set_config('app.current_org', ${ctx.orgId}, true), set_config('app.current_user', ${actor}, true), set_config('app.scope_user', ${scopeUser}, true), set_config('app.current_role', ${role}, true)`;
}

/** Identity-only scope (no org yet), used at login to list a user's memberships. */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_user', ${userId}, true)`;
    return fn(tx as Tx);
  });
}

/**
 * Token-holder scope (no session, no org): the account_link policy link_by_token_hash shows only the
 * row whose keyed token hash is set here. Used to open an invite or recovery link.
 */
export async function withLinkHash<T>(hash: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.link_token_hash', ${hash}, true)`;
    return fn(tx as Tx);
  });
}

/**
 * Records a read that Prisma's audit hook cannot see (a raw SQL query on a client-data table):
 * same row shape as an automatic read, under `entityType`, naming the record ids it concerned.
 */
export function noteRawRead(entityType: string, ids: string[], count: number) {
  als.getStore()?.events.push({ action: "read:raw", entityType, ids, count });
}

export function currentCtx(): OrgCtx | undefined {
  return als.getStore()?.ctx;
}

async function flushAudit(tx: Tx, store: Store, rolledBack: boolean) {
  if (store.held.length)
    await tx.auditEvent.createMany({
      data: store.held.map((h) => ({ ...h, meta: (h.meta ?? {}) as Prisma.InputJsonValue })),
    });
  if (!store.events.length) return;
  // Collapse repeated operations on the same model into one row per transaction (more rows when
  // there are more ids than fit in one), with the total row count.
  const grouped = new Map<string, PendingAudit>();
  for (const e of store.events) {
    const key = `${e.action}|${e.entityType}`;
    const prev = grouped.get(key);
    if (prev) {
      prev.ids = [...new Set([...prev.ids, ...e.ids])];
      prev.count += e.count;
    } else grouped.set(key, { ...e, ids: [...new Set(e.ids)] });
  }
  const data = [...grouped.values()].flatMap((e) => {
    const chunks: string[][] = [];
    for (let i = 0; i < e.ids.length; i += AUDIT_IDS_PER_ROW)
      chunks.push(e.ids.slice(i, i + AUDIT_IDS_PER_ROW));
    if (!chunks.length) chunks.push([]);
    return chunks.map((ids, part) => ({
      orgId: store.ctx.orgId,
      userId: actorId(store.ctx),
      action: e.action,
      entityType: e.entityType,
      entityId: ids[0] ?? null,
      meta: {
        ids,
        role: store.ctx.role,
        ...viewAsMeta(store.ctx),
        // A read by an admin (who sees every client), under the admin's own name.
        ...(store.ctx.isAdmin && !store.ctx.viewAs ? { admin: true } : {}),
        count: e.count,
        ...(chunks.length > 1 ? { part: part + 1, parts: chunks.length } : {}),
        ...(rolledBack ? { rolledBack: true } : {}),
      },
    }));
  });
  await tx.auditEvent.createMany({ data });
}
