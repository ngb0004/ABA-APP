/**
 * Pre-submission audit. Each check returns pass / warn / fail; any "fail"
 * blocks export. Payor rules come from the evaluator: unverified rules can only
 * warn, so they never block.
 */
import { goalNames } from "../goals/names";
import { assessmentCatalog } from "../assessments/catalog";
import { assessmentItem } from "../assessments/view";
import { diffDays, toDay, type Day } from "../dates";
import { validateBcbaText, type SourcedContext } from "../firewall";
import {
  diagnosisLinkIssues,
  duplicateRationales,
  missingValues,
  requiredCategoryChecks,
  unresolvedPlaceholders,
} from "../goals/checks";
import { benefitsFindings } from "../payors/benefits";
import type { RuleResult, ScopeFinding } from "../payors/types";
import { goalKeyKind, type PlanBundle } from "./context";
import { dataGaps, flatProgress } from "./progress";
import { SECTION_BY_KEY, sectionDone, sectionsForTopic, type SectionCondition } from "./sections";

/** Authorized codes that mean a conditional section applies. Group codes are standard CPT, not payor rules. */
const GROUP_CODES = ["97154", "97157", "97158"];

export type CheckStatus = "pass" | "warn" | "fail";
export type AuditCheck = {
  id: string;
  category: string;
  status: CheckStatus;
  message: string;
  details?: string[];
  goalId?: string;
  action?: string;
};

export const MIN_DATA_POINTS = 12;

/** The evaluator's note on an unverified rule's result (src/lib/payors/evaluate.ts). */
const UNVERIFIED_NOTE = /^Rule is unverified: check the source\.$/;

export function runPresubmissionAudit(
  b: PlanBundle,
  sourced: SourcedContext,
  ruleResults: RuleResult[],
  asOf: Day,
  /** Payor-choice findings (wrong state, plan type not recorded): warnings only. */
  scope: ScopeFinding[] = [],
): AuditCheck[] {
  const checks: AuditCheck[] = [];
  const push = (c: AuditCheck) => checks.push(c);
  const authStart = b.auth ? toDay(b.auth.startDate) : null;
  const windowStart = authStart && b.plan.type === "reauth" ? authStart : null;

  // Goals are named, never numbered, in what the BCBA reads.
  const names = goalNames(b.goals);
  const nameOf = (id: string) => names.get(id) ?? "A goal";

  // ---- Graphs
  for (const g of b.goals) {
    const pts = g.dataPoints
      .map((p) => ({ date: toDay(p.date), value: p.value }))
      .filter((p) => !windowStart || p.date >= windowStart || b.plan.type === "reauth");
    const label = nameOf(g.id);
    if (!pts.length) {
      push({
        id: `graph.missing.${g.ordinal}`,
        category: "Graphs",
        status: b.plan.type === "reauth" ? "fail" : "warn",
        message: `${label}: no data points`,
        goalId: g.id,
        action: "Enter session data or explain in the progress summary",
      });
      continue;
    }
    if (pts.length < MIN_DATA_POINTS)
      push({
        id: `graph.min.${g.ordinal}`,
        category: "Graphs",
        status: b.plan.type === "reauth" ? "fail" : "warn",
        message: `${label}: ${pts.length} data points (minimum ${MIN_DATA_POINTS})`,
        goalId: g.id,
      });
    const gaps = dataGaps(pts);
    if (gaps.length)
      push({
        id: `graph.gaps.${g.ordinal}`,
        category: "Graphs",
        status: "warn",
        message: `${label}: ${gaps.length} gap(s) over 7 days between data points`,
        details: gaps.map((x) => `${x.from} → ${x.to} (${x.days} days)`),
        goalId: g.id,
        action: "Explain the gaps (illness, holiday, cancellations) in the progress summary",
      });
    if (b.plan.type === "reauth") {
      const fp = flatProgress(pts, g.measure, asOf);
      if (fp.flat)
        push({
          id: `progress.flat.${g.ordinal}`,
          category: "Progress",
          status: g.flatExplanation?.trim() ? "pass" : "fail",
          message: g.flatExplanation?.trim()
            ? `${label}: flat progress over 8+ weeks, explained by BCBA`
            : `${label}: no improvement over the last 8 weeks. A BCBA explanation is required before export.`,
          goalId: g.id,
          action: "Record a flat-progress explanation and any program change on the goal",
        });
    }
  }

  // ---- Goals
  const goalLikes = b.goals.map((g) => ({
    id: g.id,
    ordinal: g.ordinal,
    category: g.category,
    objective: g.objective,
    rationale: g.rationale,
    replacementForGoalId: g.replacementForGoalId,
    diagnosisId: g.diagnosisId,
    deficitArea: g.deficitArea,
  }));
  const unlinked = diagnosisLinkIssues(goalLikes, b.client.diagnoses);
  push({
    id: "goals.dx_link",
    category: "Goals",
    status: unlinked.length ? "fail" : "pass",
    message: unlinked.length
      ? `${unlinked.length} goal(s) not linked to a diagnosis deficit area`
      : "Every goal is linked to a diagnosed deficit area",
    details: unlinked.map((id) => nameOf(id)),
  });
  for (const g of b.goals) {
    // Bracketed placeholders, and value references with nothing on record (a baseline with no data yet).
    const ph = [
      ...unresolvedPlaceholders(g.objective, g.rationale, g.sd, g.targetBehavior),
      ...missingValues((k) => sourced.has(k), g.objective, g.rationale),
    ];
    if (ph.length)
      push({
        id: `goals.placeholder.${g.ordinal}`,
        category: "Goals",
        status: "fail",
        message: `${nameOf(g.id)}: unresolved placeholders ${ph.join(", ")}`,
        goalId: g.id,
      });
    // Dated goal records: when a goal was introduced and when mastery is expected.
    const missingDates = [
      !g.introducedAt && "date introduced",
      !g.projectedMasteryDate && g.progressStatus !== "mastered" && g.progressStatus !== "discontinued"
        ? "projected mastery date"
        : null,
      !g.baselineLockedAt && "locked baseline",
    ].filter((x): x is string => !!x);
    if (missingDates.length)
      push({
        id: `goals.record.${g.ordinal}`,
        category: "Goals",
        status: "warn",
        message: `${nameOf(g.id)}: no ${missingDates.join(", ")}`,
        goalId: g.id,
        action: "Complete the goal record on the goals page",
      });
    if (g.status !== "approved")
      push({
        id: `goals.approved.${g.ordinal}`,
        category: "Goals",
        status: "fail",
        message: `${nameOf(g.id)} is not approved by the BCBA`,
        goalId: g.id,
      });
  }
  const dups = duplicateRationales(goalLikes);
  push({
    id: "goals.duplicate_rationale",
    category: "Goals",
    status: dups.length ? "fail" : "pass",
    message: dups.length
      ? `${dups.length} pair(s) of goals with near-identical rationale text`
      : "Rationales are distinct",
    details: dups.map((d) => `${nameOf(d.a)} and ${nameOf(d.b)} (similarity ${d.similarity})`),
  });
  for (const c of requiredCategoryChecks(goalLikes))
    push({
      id: `goals.category.${c.category}`,
      category: "Goals",
      status: c.ok ? "pass" : "fail",
      message: `${c.message} (${c.found} found)`,
    });

  // ---- Caregiver training
  const cgSessions = b.sessions.filter((s) => s.cptCode === "97156").length;
  const cgRequested = b.auth?.units.some((u) => u.cptCode === "97156");
  if (b.plan.type === "reauth" && cgRequested && cgSessions === 0)
    push({
      id: "caregiver.none",
      category: "Caregiver training",
      status: "fail",
      message: "No caregiver training (97156) sessions delivered this authorization",
    });
  for (const r of ruleResults.filter(
    (x) => x.rule.type === "min_sessions_per_auth" && x.rawStatus === "fail",
  ))
    push({
      id: `caregiver.min.${r.rule.id}`,
      category: "Caregiver training",
      status: r.status === "fail" ? "fail" : "warn",
      message: `Caregiver training below payor minimum: ${r.message}${r.rule.verified ? "" : " (unverified rule)"}`,
      details: r.evidence,
    });

  // ---- Progress summaries
  if (b.plan.type === "reauth") {
    // Skill and behavior progress may be summarized in their own sections (or the one legacy section).
    const keys = b.plan.sections.map((x) => x.key);
    const summaryKeys = new Set([
      ...(sectionsForTopic("progress_summary", keys) ?? []),
      ...(sectionsForTopic("behavior_progress_summary", keys) ?? []),
    ]);
    const text = b.plan.sections
      .filter((x) => summaryKeys.has(x.key))
      .map((x) => x.content)
      .join("\n");
    const missing = b.goals
      .filter((g) => g.category !== "caregiver" && g.progressStatus !== "new")
      .filter((g) => {
        // The exact value tokens; goal.N.baseline_date is a date, not a baseline value.
        const kind = goalKeyKind(g.measure);
        return !(
          text.includes(`{{goal.${g.ordinal}.baseline_${kind}}}`) &&
          text.includes(`{{goal.${g.ordinal}.current_${kind}}}`)
        );
      });
    push({
      id: "progress.summary",
      category: "Progress",
      status: missing.length ? "fail" : "pass",
      message: missing.length
        ? `Progress summary is thin: ${missing.length} goal(s) lack a baseline-vs-current comparison`
        : "Progress summary compares baseline and current data for every goal",
      details: missing.map((g) => nameOf(g.id)),
    });
  }

  // ---- Assessments used in this plan. Warnings only, as for VB-MAPP: an unverified
  // administration is simply left out of the plan, so an unconfirmed assessment is too.
  for (const c of assessmentChecks(b)) push(c);

  // ---- Sections and numbers
  const unapproved = b.plan.sections.filter((s) => !sectionDone(s.state));
  push({
    id: "sections.approved",
    category: "Sections",
    status: unapproved.length ? "fail" : "pass",
    message: unapproved.length
      ? `${unapproved.length} section(s) not approved`
      : "All sections approved by the BCBA",
    details: unapproved.map((s) => s.title),
  });
  // Conditional sections marked not applicable while the record says they apply.
  const applies: Record<SectionCondition, { detected: boolean; why: string; status: CheckStatus }> = {
    group: {
      detected: !!b.auth?.units.some((u) => GROUP_CODES.includes(u.cptCode) && u.approvedUnits > 0),
      why: "group codes are on the authorization",
      status: "fail",
    },
    telehealth: {
      detected: b.sessions.some((s) => !s.inPerson),
      why: "sessions were delivered remotely",
      status: "warn",
    },
    school: { detected: false, why: "", status: "warn" },
  };
  for (const s of b.plan.sections) {
    const cond = SECTION_BY_KEY.get(s.key)?.condition;
    if (!cond || s.state !== "not_applicable" || !applies[cond].detected) continue;
    push({
      id: `sections.condition.${s.key}`,
      category: "Sections",
      status: applies[cond].status,
      message: `${s.title} is marked not applicable, but ${applies[cond].why}`,
      action: "Reopen the section and complete it, or confirm it does not apply",
    });
  }
  const unsourced: string[] = [];
  for (const s of b.plan.sections) {
    // Not-applicable sections are left out of the packet, so their kept text is not checked.
    if (s.state === "not_applicable") continue;
    const v = validateBcbaText(s.content, sourced);
    if (!v.ok)
      push({
        id: `sections.tokens.${s.key}`,
        category: "Sections",
        status: "fail",
        message: `${s.title}: invalid value references`,
        details: v.errors.map((e) => `${e.kind}: ${e.detail}`),
      });
    if (v.unsourcedNumbers.length) unsourced.push(`${s.title}: ${v.unsourcedNumbers.join(", ")}`);
    const ph = unresolvedPlaceholders(s.content);
    if (ph.length)
      push({
        id: `sections.placeholder.${s.key}`,
        category: "Sections",
        status: "fail",
        message: `${s.title}: unresolved placeholders ${ph.join(", ")}`,
      });
  }
  if (unsourced.length)
    push({
      id: "sections.unsourced_numbers",
      category: "Sections",
      status: "warn",
      message: "BCBA-typed numbers without a source link. Confirm each one.",
      details: unsourced,
    });

  // ---- Medical necessity: every requested hour block linked to goals and data
  if (b.auth) {
    const hasData = (cat: (c: string) => boolean) =>
      b.goals.some((g) => cat(g.category) && g.dataPoints.length > 0);
    const links: Record<string, [boolean, string]> = {
      "97153": [hasData((c) => c !== "caregiver"), "skill acquisition or behavior goals with data"],
      "97155": [b.goals.length > 0, "goals whose protocols are modified under supervision"],
      "97156": [hasData((c) => c === "caregiver"), "caregiver goals with data"],
      "97151": [
        b.plan.sections.some(
          (x) =>
            sectionsForTopic(
              "assessment_results",
              b.plan.sections.map((y) => y.key),
            )?.includes(x.key) && x.content.trim().length > 0,
        ),
        "an assessment section",
      ],
    };
    for (const u of b.auth.units) {
      const l = links[u.cptCode];
      if (!l) continue;
      push({
        id: `necessity.${u.cptCode}`,
        category: "Medical necessity",
        status: l[0] ? "pass" : "fail",
        message: `${u.cptCode} ${l[0] ? "is linked to" : "has no link to"} ${l[1]}`,
      });
    }
  }

  // ---- Payor rules (from the evaluator)
  // Rules whose source changed, broke, or expired: a warning before submission, not a denial after.
  const stale = ruleResults.filter((r) => r.rule.trust?.status === "stale" && r.status !== "n/a");
  if (stale.length)
    push({
      id: "payor.stale_sources",
      category: "Payor rules",
      status: "warn",
      message: `${stale.length} payor rule(s) this plan relies on changed at the source or need re-checking`,
      details: stale.map(
        (r) => `${r.rule.type.replace(/_/g, " ")}: ${r.rule.trust!.reasons[0] ?? "re-check the source"}`,
      ),
      action: "Review the current payor document on the Payor rules page and re-verify these rules",
    });
  // The practice's own benefits check: a warning, never a block (it is not a payor rule).
  for (const f of benefitsFindings(
    b.benefitsChecks,
    b.auth
      ? {
          payorId: b.auth.payorId,
          payorName: b.auth.payor.name,
          startDate: b.auth.startDate,
          kind: b.auth.kind,
        }
      : null,
  ))
    push({
      id: f.id,
      category: "Benefits check",
      status: "warn",
      message: f.message,
      details: f.details,
      action: "Record a benefits check from the insurance's ⋯ menu on Records",
    });
  for (const f of scope)
    push({
      id: `payor.${f.id}`,
      category: "Payor rules",
      status: "warn",
      message: f.message,
      details: f.evidence,
      action: "Check the client's insurance on Records",
    });
  // A rule an unverified rule would pass (a required document that is present) is a confirmation,
  // not a warning: it is listed as met, and the unverified-rule caveat is said once for all of them.
  const sourceLine = (r: RuleResult) =>
    r.rule.source.name
      ? `Source: ${r.rule.source.name}${r.rule.source.version ? ` (${r.rule.source.version})` : ""}${r.rule.source.section ? `, ${r.rule.source.section}` : ""}`
      : "Source: none recorded";
  const unverifiedMet: RuleResult[] = [];
  for (const r of ruleResults) {
    if (r.status === "n/a" || (r.status === "pass" && r.rule.verified)) continue;
    const met = !r.rule.verified && r.rawStatus === "pass";
    if (met) unverifiedMet.push(r);
    push({
      id: `payor.${r.rule.id}`,
      category: "Payor rules",
      status: met ? "pass" : r.status === "fail" ? "fail" : r.status === "pass" ? "pass" : "warn",
      message: met
        ? `Met: ${r.message} (${r.rule.type.replace(/_/g, " ")})`
        : `${r.rule.type.replace(/_/g, " ")}: ${r.message}`,
      details: [...(met ? r.evidence.filter((e) => !UNVERIFIED_NOTE.test(e)) : r.evidence), sourceLine(r)],
    });
  }
  if (unverifiedMet.length)
    push({
      id: "payor.unverified_confirmations",
      category: "Payor rules",
      status: "warn",
      message: `${unverifiedMet.length} payor requirement(s) listed as met come from rules not yet verified against the payor's documents`,
      details: unverifiedMet.map((r) => `${r.rule.type.replace(/_/g, " ")}: ${r.message}`),
      action: "Check these requirements against the payor's current documents (Payor rules page)",
    });

  // ---- Universal checks
  const att = b.client.attachments;
  const unsigned = att.filter((a) => !a.caregiverSigned && a.kind !== "outcome_measure");
  push({
    id: "universal.caregiver_signatures",
    category: "Universal",
    status: unsigned.length ? "warn" : "pass",
    message: unsigned.length
      ? `${unsigned.length} document(s) without a caregiver signature`
      : "Caregiver signatures on file for all documents",
    details: unsigned.map((a) => a.title),
  });
  const formRules = ruleResults.filter(
    (r) => r.rule.type === "required_document" && /form|cover/i.test(String(r.rule.params.doc ?? "")),
  );
  const formMissing = formRules.filter((r) => r.rawStatus === "fail");
  push({
    id: "universal.payor_form",
    category: "Universal",
    status: formRules.length === 0 ? "warn" : formMissing.length ? "warn" : "pass",
    message:
      formRules.length === 0
        ? "No payor request form rule on file; confirm the correct form"
        : formMissing.length
          ? `Payor form/cover missing: ${formMissing.map((r) => r.rule.params.doc).join(", ")}`
          : "Correct payor request form attached",
  });
  const dxEval = att.some((a) => a.kind === "diagnostic_evaluation");
  push({
    id: "universal.diagnostic_evaluation",
    category: "Universal",
    status: dxEval ? "pass" : "fail",
    message: dxEval ? "Diagnostic evaluation attached" : "Diagnostic evaluation not attached",
  });
  if (b.client.hasIep) {
    const iep = att.some((a) => a.kind === "iep");
    push({
      id: "universal.iep",
      category: "Universal",
      status: iep ? "pass" : "fail",
      message: iep ? "IEP attached" : "Client has an IEP but it is not attached",
    });
  }
  const secondary = b.client.payors.filter((p) => p.priority === "secondary");
  if (secondary.length) {
    const unsignedSec = secondary.filter((p) => !p.secondaryDocsSigned);
    push({
      id: "universal.secondary",
      category: "Universal",
      status: unsignedSec.length ? "fail" : "pass",
      message: unsignedSec.length
        ? `Secondary insurance (${unsignedSec.map((p) => p.payor.name).join(", ")}): documents not signed`
        : "Secondary insurance checked and documents signed",
    });
  }
  const dateIssues: string[] = [];
  const planDay = toDay(b.plan.createdOn);
  for (const d of b.client.diagnoses)
    if (d.evaluationDate && toDay(d.evaluationDate) > planDay)
      dateIssues.push(`Diagnostic evaluation dated after the plan (${toDay(d.evaluationDate)})`);
  for (const a of b.administrations)
    if (a.testDate && toDay(a.testDate) > asOf)
      dateIssues.push(`VB-MAPP administration ${a.adminNumber} dated in the future`);
  for (const a of b.assessments)
    if (b.plan.assessmentIds.includes(a.id) && toDay(a.administeredOn) > asOf)
      dateIssues.push(`${assessmentName(a)} dated in the future`);
  const latest = b.administrations.at(-1);
  if (
    latest?.testDate &&
    b.auth &&
    b.plan.type === "reauth" &&
    diffDays(toDay(b.auth.endDate), toDay(latest.testDate)) > 120
  )
    dateIssues.push("Latest VB-MAPP is more than four months before the authorization end");
  push({
    id: "universal.dates",
    category: "Universal",
    status: dateIssues.length ? "fail" : "pass",
    message: dateIssues.length
      ? "Plan and evaluation dates are inconsistent"
      : "Plan and evaluation dates are consistent",
    details: dateIssues,
  });
  push({
    id: "universal.routing",
    category: "Universal",
    status: "warn",
    message: "Confirm documents are routed to the payor and physician where required (manual check)",
  });

  return checks;
}

const assessmentName = (a: PlanBundle["assessments"][number]) => {
  const i = assessmentItem(assessmentCatalog(), "", a);
  return [i.typeName, i.moduleName, i.formName].filter(Boolean).join(" · ");
};

/**
 * The plan's assessment selection: none used, selected ones still in draft, score imports
 * waiting for review, and sections flagged for a redraft after the selection changed.
 */
export function assessmentChecks(b: PlanBundle): AuditCheck[] {
  const out: AuditCheck[] = [];
  const selected = b.assessments.filter((a) => b.plan.assessmentIds.includes(a.id));
  const confirmed = selected.filter((a) => a.status === "confirmed");
  const drafts = selected.filter((a) => a.status !== "confirmed");
  const action = "Choose them under “Assessments used in this plan” at the top of the plan";
  if (!confirmed.length && !b.administrations.length)
    out.push({
      id: "assessments.none",
      category: "Assessments",
      status: "warn",
      message: "This plan uses no assessments",
      action,
    });
  else
    out.push({
      id: "assessments.none",
      category: "Assessments",
      status: "pass",
      message: `This plan uses ${confirmed.length + b.administrations.length} assessment(s)`,
    });
  if (drafts.length)
    out.push({
      id: "assessments.drafts",
      category: "Assessments",
      status: "warn",
      message: `${drafts.length} selected assessment(s) still in draft: their scores are left out until a BCBA confirms them`,
      details: drafts.map((a) => `${assessmentName(a)}, ${toDay(a.administeredOn)}`),
      action: "Review and confirm them on the client's Assessments page",
    });
  if (b.pendingImports)
    out.push({
      id: "assessments.imports",
      category: "Assessments",
      status: "warn",
      message: `${b.pendingImports} score import(s) not yet reviewed: they are not in the plan until confirmed`,
      action: "Review the imports on the client's Assessments page",
    });
  const redraft = b.plan.sections.filter((s) => s.redraftReason && s.state !== "not_applicable");
  if (redraft.length)
    out.push({
      id: "assessments.redraft",
      category: "Assessments",
      status: "warn",
      message: `${redraft.length} section(s) need a redraft: the plan's assessments changed after they were written`,
      details: redraft.map((s) => s.title),
      action: "Redraft or edit each one, then approve it",
    });
  return out;
}

export function exportBlockers(checks: AuditCheck[]) {
  return checks.filter((c) => c.status === "fail");
}
