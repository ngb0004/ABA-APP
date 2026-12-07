import type { Prisma, Role } from "@prisma/client";
import { audit } from "../audit";
import { withOrg, type OrgCtx, type Tx } from "../db";
import { HttpError, log } from "../log";

/**
 * Who may see which client: the one place the rule lives in application code.
 *
 *   BCBA, auth coordinator: every client in the practice.
 *   BCaBA, RBT:             only the clients they are assigned to (client_assignment).
 *   Parent:                 none (parents have no client pages).
 *   An admin (any staff role with membership.isAdmin): every client in the practice.
 *
 * While an admin views the app as someone (src/lib/auth/view-as.ts), the context is that member's,
 * so this rule gives exactly their clients.
 *
 * The database enforces the same rule (RLS policies `client_access` on `client` and every
 * client-child table; migration 20261207090000_client_assignments, function app_client_visible).
 * Services check it first so an unassigned request is refused (404, audited as access:denied)
 * before any client row is read.
 *
 * What each role may see of a client it can open is a separate question: src/lib/sensitivity.ts.
 */
export type ClientScope = "all" | "assigned" | "none";

export const CLIENT_SCOPE: Record<Role, ClientScope> = {
  BCBA: "all",
  AUTH_COORDINATOR: "all",
  BCaBA: "assigned",
  RBT: "assigned",
  PARENT: "none",
};

export function clientScope(role: Role | null | undefined): ClientScope {
  return role ? CLIENT_SCOPE[role] : "none";
}

/** The scope of a member: their role's, or every client for an admin (never a parent). */
export function ctxClientScope(ctx: Pick<OrgCtx, "role" | "isAdmin">): ClientScope {
  if (ctx.isAdmin && ctx.role && ctx.role !== "PARENT") return "all";
  return clientScope(ctx.role);
}

/** Roles a client can be assigned to (staff; a parent's link to their child is a different thing). */
export const ASSIGNABLE_ROLES: readonly Role[] = ["BCBA", "BCaBA", "RBT", "AUTH_COORDINATOR"];

/** Prisma filter for client lists: everything, the caller's assigned clients, or nothing. */
export function visibleClientsWhere(ctx: OrgCtx): Prisma.ClientWhereInput {
  const scope = ctxClientScope(ctx);
  if (scope === "all") return {};
  if (scope === "none" || !ctx.userId) return { id: { in: [] } };
  return { assignments: { some: { membership: { userId: ctx.userId, orgId: ctx.orgId, role: ctx.role! } } } };
}

/** Thrown for a client (or a client's record) the caller may not see: answered as 404, already audited. */
export class ClientNotFoundError extends HttpError {
  /** The access:denied row is written; the API wrapper must not write a second one. */
  readonly audited = true;
  constructor() {
    super(404, "Not found");
  }
}

/** Record kinds that belong to a client, looked up by their own id. */
export type ClientRecordKind =
  "Client" | "Plan" | "Goal" | "VbmappImport" | "AssessmentImport" | "Assessment" | "PayorLetter";

/** The client a record belongs to, as RLS shows it (an unassigned client's records are not visible). */
async function clientOfRecord(tx: Tx, kind: Exclude<ClientRecordKind, "Client">, id: string) {
  const q = { where: { id }, select: { clientId: true } } as const;
  const row =
    kind === "Plan"
      ? await tx.plan.findUnique(q)
      : kind === "Goal"
        ? await tx.goal.findUnique(q)
        : kind === "VbmappImport"
          ? await tx.vbmappImport.findUnique(q)
          : kind === "AssessmentImport"
            ? await tx.assessmentImport.findUnique(q)
            : kind === "Assessment"
              ? await tx.assessment.findUnique(q)
              : await tx.payorLetter.findUnique(q);
  return row?.clientId ?? null;
}

/**
 * Is the caller assigned to this client? Asked of client_assignment (no client row is read), with
 * the caller's own membership in this practice and role.
 */
async function isAssigned(tx: Tx, ctx: OrgCtx, clientId: string): Promise<boolean> {
  if (!ctx.userId || !ctx.role) return false;
  const n = await tx.clientAssignment.count({
    where: {
      clientId,
      orgId: ctx.orgId,
      membership: { userId: ctx.userId, orgId: ctx.orgId, role: ctx.role },
    },
  });
  return n > 0;
}

/**
 * Refuses (404, audited) unless the caller may see the client a record belongs to. For the
 * all-client roles nothing is looked up: a missing record stays the service's own 404. Returns the
 * client id when it was looked up.
 */
export async function assertClientAccess(
  tx: Tx,
  ctx: OrgCtx,
  kind: ClientRecordKind,
  id: string,
): Promise<string | null> {
  const scope = ctxClientScope(ctx);
  if (scope === "all") return null;
  let clientId: string | null = null;
  if (scope === "assigned") {
    // RLS already hides an unassigned client's records, so a miss here is either.
    clientId = kind === "Client" ? id : await clientOfRecord(tx, kind, id);
    if (clientId && (await isAssigned(tx, ctx, clientId))) return clientId;
  }
  await recordClientDenied(ctx, kind, id);
  throw new ClientNotFoundError();
}

/** Shorthand for a client id. */
export const assertClientIdAccess = (tx: Tx, ctx: OrgCtx, clientId: string) =>
  assertClientAccess(tx, ctx, "Client", clientId);

/**
 * The `access:denied` row for a refused client, in its own transaction (the request's own rolls
 * back). Ids and the role only; never a name.
 */
export async function recordClientDenied(ctx: OrgCtx, kind: ClientRecordKind, id: string) {
  log.warn("Client access denied", { kind, role: ctx.role });
  try {
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: "access:denied",
        entityType: kind,
        entityId: id,
        meta: { status: 404, reason: "client_not_assigned", role: ctx.role, scope: ctxClientScope(ctx) },
      }),
    );
  } catch {
    log.error("Could not record a denied client access", { kind });
  }
}
