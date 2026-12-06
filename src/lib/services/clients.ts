import type { Role } from "@prisma/client";
import {
  authEndAlert,
  caseloadCalendar,
  DEFAULT_CALENDAR_SETTINGS,
  type CalendarSettings,
} from "../calendar";
import type { ClientStatus } from "../client-status";
import type { OrgCtx, Tx } from "../db";
import { withOrg } from "../db";
import { ageYears, toDay, type Day } from "../dates";
import { availabilityFit, priorEvaluationChecklist, safetyFlags, allowedSigners } from "../intake/derive";
import { FIELD_BY_ID, type IntakeAnswers } from "../intake/schema";
import { registerClientNames } from "../log";
import { can, requirePermission } from "../permissions";
import { assertClientIdAccess, visibleClientsWhere } from "../access/clients";
import { fieldAccess, redactClient, redactMemberIds, redactRestricted } from "../sensitivity";
import { supervisionByMonth } from "../supervision";
import { DEFAULT_TIME_ZONE, isTimeZone } from "../time-format";
import { computeUtilization, type UnitBasis } from "../utilization";
import { historicalAsOf, historicalRuleResults, historicalUtilization } from "../inactive-view";
import { assessmentDueDaysOf } from "../payors/measure-due";
import { evaluateClientRules, loadApplicableRules } from "./payors";

export function orgSettings(settings: unknown): CalendarSettings & {
  offices: { state: string; address: string }[];
  statesServed: string[];
  timeZone: string;
} {
  const s = (settings ?? {}) as Partial<CalendarSettings> & {
    offices?: { state: string; address: string }[];
    statesServed?: string[];
    timeZone?: string;
  };
  const offices = s.offices ?? [];
  return {
    reauthLeadDays: s.reauthLeadDays ?? DEFAULT_CALENDAR_SETTINGS.reauthLeadDays,
    // The older reassessmentLeadDays (same meaning) is no longer read: the BCBA set 30 days (#44).
    assessmentDueDays: assessmentDueDaysOf(s),
    alertDays: s.alertDays ?? DEFAULT_CALENDAR_SETTINGS.alertDays,
    offices,
    // Never chosen: the states the practice has offices in. A saved empty list stays empty.
    statesServed: s.statesServed ?? [...new Set(offices.map((o) => o.state.toUpperCase()))].sort(),
    // Times are shown in the practice's zone; Eastern until the practice picks one.
    timeZone: s.timeZone && isTimeZone(s.timeZone) ? s.timeZone : DEFAULT_TIME_ZONE,
  };
}

/** The practice's time zone, for showing stored times (any role may read it). */
export async function practiceTimeZone(ctx: OrgCtx): Promise<string> {
  return withOrg(ctx, async (tx) => {
    const org = await tx.org.findUnique({ where: { id: ctx.orgId }, select: { settings: true } });
    return orgSettings(org?.settings).timeZone;
  });
}

export const displayName = (c: { preferredName: string | null; firstName: string }) =>
  c.preferredName || c.firstName;

/**
 * The clients page: one tab per status (inactive clients are the separate folder), with both counts.
 */
export async function listClients(ctx: OrgCtx, status: ClientStatus = "active") {
  requirePermission(ctx.role, "client:read");
  const see = fieldAccess(ctx.role);
  const visible = visibleClientsWhere(ctx);
  return withOrg(ctx, async (tx) => {
    const rows = await tx.client.findMany({
      where: { status, ...visible },
      include: {
        payors: { include: { payor: true } },
        authorizations: { orderBy: { endDate: "desc" }, take: 1 },
      },
      orderBy: status === "inactive" ? [{ inactiveSince: "desc" }, { lastName: "asc" }] : { lastName: "asc" },
    });
    for (const c of rows) {
      registerClientNames(c);
    }
    // Without the payor group (RBTs) the list carries no insurance or authorization numbers.
    const clients = rows.map((c) => ({
      ...c,
      payors: see.payor ? c.payors : [],
      authorizations: see.payor ? c.authorizations : [],
    }));
    const grouped = await tx.client.groupBy({ by: ["status"], where: visible, _count: { _all: true } });
    const count = (s: ClientStatus) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return { clients, see, counts: { active: count("active"), inactive: count("inactive") } };
  });
}

export type ClientAlert = { level: "info" | "warn" | "danger"; message: string; source?: string };

export async function clientDetail(ctx: OrgCtx, clientId: string, asOf: Day) {
  requirePermission(ctx.role, "client:read");
  const see = fieldAccess(ctx.role);
  return withOrg(ctx, async (tx) => {
    await assertClientIdAccess(tx, ctx, clientId);
    const full = await tx.client.findUniqueOrThrow({
      where: { id: clientId },
      include: {
        diagnoses: { orderBy: [{ isPrimary: "desc" }, { icd10Code: "asc" }] },
        payors: { include: { payor: true } },
        attachments: true,
        authorizations: { include: { units: true, payor: true }, orderBy: { endDate: "desc" } },
        intakes: true,
        administrations: { orderBy: { adminNumber: "asc" } },
        plans: { orderBy: { createdAt: "desc" } },
      },
    });
    registerClientNames(full);
    // Fields this role may not see never leave the service (src/lib/sensitivity.ts).
    const client = {
      ...redactClient(ctx.role, full),
      payors: see.payor ? redactMemberIds(ctx.role, full.payors) : [],
      authorizations: see.payor
        ? full.authorizations
        : full.authorizations.map((a) => ({ ...a, authNumber: "", payor: { ...a.payor, name: "" } })),
      intakes: see.intake ? full.intakes : [],
      plans: can(ctx.role, "plan:read") ? full.plans : [],
    };
    const org = await tx.org.findUniqueOrThrow({ where: { id: client.orgId } });
    const settings = orgSettings(org.settings);
    const auth = client.authorizations[0] ?? null;
    const sessions = auth
      ? await tx.serviceSession.findMany({ where: { authorizationId: auth.id }, orderBy: { date: "asc" } })
      : [];
    const intake = client.intakes[0] ?? null;
    const rawAnswers = (full.intakes[0]?.answers ?? {}) as IntakeAnswers;
    // Everything derived from intake (prior evaluations, availability, safety) follows the intake
    // group too: a role without it sees none of the parent's answers, raw or derived.
    const intakeSeen: IntakeAnswers = see.intake ? rawAnswers : {};
    const answers = redactRestricted(
      intakeSeen,
      (k) => FIELD_BY_ID.get(k)?.sensitivity ?? "normal",
      ctx.role,
    ) as IntakeAnswers;

    // An inactive (discontinued) client's figures are history: evaluated as of the inactive date, with
    // nothing flagged or due (the page says why instead).
    const inactive = client.status === "inactive";
    const evalAsOf = inactive ? historicalAsOf(asOf, client.inactiveSince) : asOf;
    const liveUtilization = auth
      ? computeUtilization(
          {
            startDate: toDay(auth.startDate),
            endDate: toDay(auth.endDate),
            units: auth.units.map((u) => ({
              cptCode: u.cptCode,
              approvedUnits: u.approvedUnits,
              unitBasis: u.unitBasis as UnitBasis,
            })),
          },
          sessions.map((s) => ({ cptCode: s.cptCode, date: toDay(s.date), units: s.units })),
          evalAsOf,
        )
      : [];
    const utilization = inactive ? historicalUtilization(liveUtilization) : liveUtilization;
    const supervision = auth
      ? supervisionByMonth(
          sessions.map((s) => ({
            cptCode: s.cptCode,
            date: toDay(s.date),
            units: s.units,
            inPerson: s.inPerson,
            providerId: s.providerId,
            providerRole: s.providerRole,
          })),
          { start: toDay(auth.startDate), end: toDay(auth.endDate), asOf: evalAsOf },
        )
      : [];
    const evaluated = await evaluateClientRules(tx, clientId, evalAsOf);
    const payorScope = evaluated.scope;
    const ruleResults = inactive
      ? historicalRuleResults(evaluated.results, client.inactiveSince ? toDay(client.inactiveSince) : null)
      : evaluated.results;

    const alerts: ClientAlert[] = [];
    if (auth && !inactive) {
      const a = authEndAlert(toDay(auth.endDate), asOf, settings);
      if (a) alerts.push({ level: a.level <= 14 ? "danger" : "warn", message: a.message });
    }
    for (const u of inactive ? [] : utilization)
      if (u.flag)
        alerts.push({
          level: "warn",
          message: `${u.cptCode}: ${u.flag === "under" ? "under-delivery" : "over-delivery"} (${Math.round((u.pctToDate ?? 0) * 100)}% of approved to date)`,
        });
    // Payor rules and their alerts need the payor group (not RBTs).
    for (const r of inactive || !see.payor ? [] : ruleResults) {
      if (r.rawStatus !== "fail") continue;
      if (
        [
          "min_sessions_per_auth",
          "supervision_ratio",
          "outcome_measure_schedule",
          "daily_cap",
          "concurrent_billing",
          "request_timing",
        ].includes(r.rule.type)
      ) {
        const label =
          r.rule.type === "min_sessions_per_auth" && String(r.rule.params.code) === "97156"
            ? "Caregiver training shortfall: "
            : "";
        alerts.push({
          level: r.rule.params.severity_if_missed === "hard_alert" ? "danger" : "warn",
          message: `${label}${r.message}${r.rule.verified ? "" : " (unverified rule)"}`,
          source: r.rule.source.name ?? undefined,
        });
      }
    }
    if (!inactive && see.payor)
      for (const f of payorScope) alerts.push({ level: "warn", message: f.message });
    const fit = availabilityFit(intakeSeen, auth?.recommendedHoursPerWeek);
    if (fit.fits === false && !inactive && see.intake)
      alerts.push({
        level: "warn",
        message: `Availability (${fit.available} h/week) does not fit recommended hours (${fit.recommended} h/week)`,
      });

    const primaryPayor = full.payors.find((p) => p.priority === "primary");
    const rules = primaryPayor ? await loadApplicableRules(tx, primaryPayor) : [];
    const events =
      auth && !inactive
        ? caseloadCalendar(
            [
              {
                clientId,
                authNumber: auth.authNumber,
                startDate: toDay(auth.startDate),
                endDate: toDay(auth.endDate),
                kind: auth.kind as "initial" | "reauth",
                rules,
              },
            ],
            asOf,
            60,
            settings,
          )
        : [];

    return {
      client,
      inactive,
      age: ageYears(toDay(full.dob), asOf),
      see,
      auth,
      sessions,
      intake,
      answers,
      utilization,
      supervision,
      ruleResults: see.payor ? ruleResults : [],
      payorScope: see.payor ? payorScope : [],
      alerts,
      events: see.payor ? events : [],
      safety: see.intake ? safetyFlags(rawAnswers) : [],
      uploads: priorEvaluationChecklist(intakeSeen, client.attachments),
      signers: canSeeRestricted(ctx.role) ? allowedSigners(rawAnswers, client.guardians as never) : null,
      availability: fit,
    };
  });
}

const canSeeRestricted = (role: Role | null) => role === "BCBA";

/** The caseload dashboard: active clients' due dates (and, via clientDetail, their alerts). */
export async function caseload(ctx: OrgCtx, asOf: Day, days = 60) {
  requirePermission(ctx.role, "client:read");
  const see = fieldAccess(ctx.role);
  // BCaBAs and RBTs see their own caseload: the clients assigned to them.
  const visible = visibleClientsWhere(ctx);
  return withOrg(ctx, async (tx) => {
    const org = await tx.org.findUniqueOrThrow({ where: { id: ctx.orgId } });
    const settings = orgSettings(org.settings);
    // Active clients only: an inactive (discontinued) client has nothing due and raises no alerts.
    const rows = await tx.client.findMany({
      where: { status: "active", ...visible },
      include: { payors: true, authorizations: { orderBy: { endDate: "desc" }, take: 1 } },
    });
    const auths = [];
    // Due dates come from authorizations and payor rules: the payor group (not RBTs).
    for (const c of see.payor ? rows : []) {
      const a = c.authorizations[0];
      const p = c.payors.find((x) => x.priority === "primary");
      if (!a) continue;
      auths.push({
        clientId: c.id,
        authNumber: a.authNumber,
        startDate: toDay(a.startDate),
        endDate: toDay(a.endDate),
        kind: a.kind as "initial" | "reauth",
        rules: p ? await loadApplicableRules(tx, p) : [],
      });
    }
    const names = new Map(rows.map((c) => [c.id, displayName(c)]));
    const clients = rows.map((c) => ({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      preferredName: c.preferredName,
    }));
    return {
      events: caseloadCalendar(auths, asOf, days, settings).map((e) => ({
        ...e,
        clientName: names.get(e.clientId) ?? "",
      })),
      clients,
      inactiveCount: await tx.client.count({ where: { status: "inactive", ...visible } }),
    };
  });
}

export async function getClientForTx(tx: Tx, id: string) {
  return tx.client.findUniqueOrThrow({
    where: { id },
    include: { payors: true, diagnoses: { orderBy: [{ isPrimary: "desc" }, { icd10Code: "asc" }] } },
  });
}
