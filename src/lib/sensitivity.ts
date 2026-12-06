import type { Role } from "@prisma/client";
import { ForbiddenError } from "./log";
import { can } from "./permissions";

export type Sensitivity = "normal" | "sensitive" | "restricted";

/**
 * What a field is, for deciding who sees it (minimum necessary, 45 CFR 164.502(b) and 164.514(d)).
 * Which clients a role sees at all is src/lib/access/clients.ts; this is what it sees of them.
 */
export type FieldGroup =
  /** Name, preferred name, service address, guardians' names and relationships. */
  | "identity"
  /** Date of birth. Roles without it see the age only. */
  | "birth_date"
  /** Insurance member ID. */
  | "member_id"
  /** Payors, plan types, authorization numbers, benefits checks, payor rules and letters. */
  | "payor"
  /** Guardians' legal custody and who may sign. */
  | "custody"
  /** Intake answers (normal and sensitive fields) and what is derived from them (safety flags). */
  | "intake"
  /** Restricted intake fields and the BCBA's restricted-history statement. */
  | "restricted"
  /** Goal objectives, rationales and data; assessment scores. Titles and dates are not clinical. */
  | "clinical";

/**
 * Field-level tags for model columns (and the plan's restricted statement). Intake fields carry
 * their own sensitivity in the intake schema: restricted ones are group "restricted", the rest "intake".
 */
export const FIELD_SENSITIVITY: Record<
  string,
  Record<string, { sensitivity: Sensitivity; group: FieldGroup }>
> = {
  Client: {
    firstName: { sensitivity: "sensitive", group: "identity" },
    lastName: { sensitivity: "sensitive", group: "identity" },
    preferredName: { sensitivity: "sensitive", group: "identity" },
    serviceAddress: { sensitivity: "sensitive", group: "identity" },
    guardians: { sensitivity: "sensitive", group: "identity" },
    "guardians.legalCustody": { sensitivity: "sensitive", group: "custody" },
    "guardians.canSign": { sensitivity: "sensitive", group: "custody" },
    dob: { sensitivity: "sensitive", group: "birth_date" },
  },
  ClientPayor: {
    memberId: { sensitivity: "sensitive", group: "member_id" },
    payorId: { sensitivity: "normal", group: "payor" },
    planName: { sensitivity: "normal", group: "payor" },
    planType: { sensitivity: "normal", group: "payor" },
  },
  Authorization: {
    authNumber: { sensitivity: "normal", group: "payor" },
    payorId: { sensitivity: "normal", group: "payor" },
  },
  BenefitsCheck: { "*": { sensitivity: "normal", group: "payor" } },
  PayorLetter: { "*": { sensitivity: "normal", group: "payor" } },
  Intake: { answers: { sensitivity: "sensitive", group: "intake" } },
  Goal: {
    objective: { sensitivity: "sensitive", group: "clinical" },
    rationale: { sensitivity: "sensitive", group: "clinical" },
    barriers: { sensitivity: "sensitive", group: "clinical" },
  },
  GoalDataPoint: { "*": { sensitivity: "sensitive", group: "clinical" } },
  AssessmentScore: { "*": { sensitivity: "sensitive", group: "clinical" } },
  MilestoneScore: { "*": { sensitivity: "sensitive", group: "clinical" } },
  PlanSection: { "items.restricted_statement.note": { sensitivity: "restricted", group: "restricted" } },
};

/**
 * Which field groups each role sees, for the clients it may open. Defaults chosen as the minimum
 * necessary for each job; the BCBA confirms them (docs/QUESTIONS_FOR_BCBA.md).
 *
 * - BCBA: everything.
 * - BCaBA: clinical work under the BCBA; no member IDs, no custody details, no restricted history.
 * - RBT: delivers sessions: the client, intake (for safety and preferences) and goals. Age instead of
 *   the date of birth; no insurance, authorization numbers or payor rules.
 * - Auth coordinator: insurance, authorizations, payor rules, benefits checks, sessions and units,
 *   documents and packets. No intake answers, restricted history, goal text beyond names, or scores.
 * - Parent: none here (parents have no client pages).
 */
export const ROLE_FIELD_GROUPS: Record<Role, readonly FieldGroup[]> = {
  BCBA: ["identity", "birth_date", "member_id", "payor", "custody", "intake", "restricted", "clinical"],
  BCaBA: ["identity", "birth_date", "payor", "intake", "clinical"],
  RBT: ["identity", "intake", "clinical"],
  AUTH_COORDINATOR: ["identity", "birth_date", "member_id", "payor", "custody"],
  PARENT: [],
};

export function canSeeGroup(role: Role | null | undefined, group: FieldGroup): boolean {
  return !!role && ROLE_FIELD_GROUPS[role].includes(group);
}

/** Refuses (403 "Forbidden: field:<group>") a role without the group, for pages made of that group. */
export function requireGroup(role: Role | null | undefined, group: FieldGroup): void {
  if (!canSeeGroup(role, group)) throw new ForbiddenError(`field:${group}`);
}

/** May this role see this model field? Unlisted fields are visible to anyone who can open the record. */
export function canSeeField(role: Role | null | undefined, model: string, field: string): boolean {
  const tags = FIELD_SENSITIVITY[model];
  const tag = tags?.[field] ?? tags?.["*"];
  return tag ? canSeeGroup(role, tag.group) : !!role;
}

/** The groups as flags, for views. */
export function fieldAccess(role: Role | null | undefined) {
  return {
    birthDate: canSeeGroup(role, "birth_date"),
    memberId: canSeeGroup(role, "member_id"),
    payor: canSeeGroup(role, "payor"),
    custody: canSeeGroup(role, "custody"),
    intake: canSeeGroup(role, "intake"),
    restricted: canSeeGroup(role, "restricted"),
    clinical: canSeeGroup(role, "clinical"),
  };
}
export type FieldAccess = ReturnType<typeof fieldAccess>;

/** Drop restricted keys for roles that may not see them (BCBA only). */
export function redactRestricted<T extends Record<string, unknown>>(
  values: T,
  sensitivityOf: (key: string) => Sensitivity,
  role: Role | null | undefined,
): Partial<T> {
  if (can(role, "client:read_restricted") && canSeeGroup(role, "restricted")) return values;
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(values)) {
    if (sensitivityOf(k) !== "restricted") (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

type Guardian = { name: string; relationship: string; legalCustody?: boolean; canSign?: boolean };

/**
 * A client record as this role may see it: the date of birth (null without birth_date) and guardians
 * without custody and signing flags (without custody).
 */
export function redactClient<C extends { dob: Date; guardians: unknown }>(
  role: Role | null | undefined,
  c: C,
): Omit<C, "dob" | "guardians"> & { dob: Date | null; guardians: Guardian[] } {
  const see = fieldAccess(role);
  const guardians = (Array.isArray(c.guardians) ? (c.guardians as Guardian[]) : []).map((g) =>
    see.custody ? g : { name: g.name, relationship: g.relationship },
  );
  return { ...c, dob: see.birthDate ? c.dob : null, guardians };
}

/** Insurance rows as this role may see them: member IDs become null without member_id. */
export function redactMemberIds<P extends { memberId: string }>(
  role: Role | null | undefined,
  payors: P[],
): (Omit<P, "memberId"> & { memberId: string | null })[] {
  const see = canSeeGroup(role, "member_id");
  return payors.map((p) => ({ ...p, memberId: see ? p.memberId : null }));
}
