import type { Role } from "@prisma/client";
import { ForbiddenError } from "./log";
import { ROLE_FIELD_GROUPS, type FieldGroup } from "./sensitivity";

/**
 * The permission matrix: role × action, in one place.
 * Only BCBA can approve, sign, or finalize. RBT enters data only. The auth
 * coordinator handles documents and packets only. A parent signs assigned
 * documents only. Which clients each role sees is src/lib/access/clients.ts;
 * which fields of them, src/lib/sensitivity.ts.
 */
export const ACTIONS = [
  "client:read",
  "client:write",
  /** Mark a client inactive (discontinued) or active again. */
  "client:status",
  "client:read_restricted",
  /** Assign staff to a client's care team (which decides who of the BCaBAs and RBTs sees it). */
  "client:assign",
  /** Read intake answers (restricted ones also need client:read_restricted). */
  "intake:read",
  /** Open a treatment plan. RBTs work from the Goals page instead (minimum necessary). */
  "plan:read",
  "data:enter",
  /**
   * Import sessions from a practice-management or data-collection export (one client's or the whole
   * practice's), and undo an import. The BCBA and the auth coordinator (both see every client).
   */
  "session:import",
  "intake:write",
  "vbmapp:import",
  "vbmapp:confirm",
  /** Enter or edit a draft assessment of any type (same roles as importing a VB-MAPP). */
  "assessment:write",
  /** Confirm an assessment's scores (same roles as confirming a VB-MAPP import). */
  "assessment:confirm",
  "goal:write",
  "goal:approve",
  "plan:create",
  "section:draft",
  "section:edit",
  "section:approve",
  "plan:sign",
  "plan:finalize",
  "document:manage",
  "packet:manage",
  "letter:upload",
  "letter:confirm",
  "document:sign_assigned",
  "payor:read",
  "payor:verify",
  "audit:read",
  /** Insurance and authorizations on a client. */
  "insurance:manage",
  /** Practice settings and team members. */
  "org:manage",
  "export:pdf",
  /**
   * Right of access (45 CFR 164.524): log a family's request for a copy of the record and produce the
   * client record export. BCBA only: it discloses everything, restricted history included.
   */
  "record:export",
] as const;
export type Action = (typeof ACTIONS)[number];

/**
 * Actions only an admin may take, whatever their role (the admin add-on, membership.isAdmin): the
 * practice's settings, its team and its plan. On the Solo plan the one BCBA is the admin.
 */
export const ADMIN_ONLY: ReadonlySet<Action> = new Set<Action>(["org:manage"]);

/**
 * What the admin add-on grants on top of the member's own role: every client (src/lib/access/
 * clients.ts), editing any client's record, insurance, status and care team, payor rules and the
 * audit log. Never clinical sign-off (approve, sign, finalize) and never field groups the role does
 * not have (restricted history, clinical data): those stay with the role (src/lib/sensitivity.ts).
 */
export const ADMIN_ACTIONS: readonly Action[] = [
  "client:read",
  "client:write",
  "client:status",
  "client:assign",
  "insurance:manage",
  "payor:read",
  "audit:read",
  "org:manage",
];

/**
 * Admin actions that only make sense for a role that can see the field group they write: managing
 * insurance writes payors, plans and authorization numbers (the payor group), so an admin RBT (no payor
 * group) does not get it. Field groups inside an allowed action (member IDs, custody, date of birth)
 * are checked where they are written (src/lib/services/records.ts).
 */
const ADMIN_ACTION_GROUP: Partial<Record<Action, FieldGroup>> = { "insurance:manage": "payor" };

export const PERMISSIONS: Record<Role, readonly Action[]> = {
  BCBA: ACTIONS.filter((a) => a !== "document:sign_assigned" && !ADMIN_ONLY.has(a)),
  // BCaBA scope is an open question (docs/QUESTIONS_FOR_BCBA.md). Safest default:
  // may read and enter data, may not approve/sign/finalize or see restricted fields.
  BCaBA: ["client:read", "intake:read", "plan:read", "data:enter", "payor:read"],
  RBT: ["client:read", "intake:read", "data:enter"],
  AUTH_COORDINATOR: [
    "client:read",
    "plan:read",
    "session:import",
    "document:manage",
    "insurance:manage",
    "packet:manage",
    "letter:upload",
    "payor:read",
    "export:pdf",
  ],
  PARENT: ["document:sign_assigned"],
};

/** A role alone, or a member (role plus the admin add-on), e.g. an OrgCtx. */
export type Who = Role | null | undefined | { role: Role | null; isAdmin?: boolean };

function parts(who: Who): { role: Role | null; admin: boolean } {
  if (who && typeof who === "object")
    return { role: who.role, admin: !!who.isAdmin && who.role !== "PARENT" };
  return { role: who ?? null, admin: false };
}

/** Is this action allowed? Pass the context (not just its role) wherever the admin add-on matters. */
export function can(who: Who, action: Action): boolean {
  const { role, admin } = parts(who);
  if (!role) return false;
  if (ADMIN_ONLY.has(action)) return admin;
  if (PERMISSIONS[role].includes(action)) return true;
  if (!admin || !ADMIN_ACTIONS.includes(action)) return false;
  const group = ADMIN_ACTION_GROUP[action];
  return !group || ROLE_FIELD_GROUPS[role].includes(group);
}

export function requirePermission(who: Who, action: Action): void {
  if (!can(who, action)) throw new ForbiddenError(action);
}
