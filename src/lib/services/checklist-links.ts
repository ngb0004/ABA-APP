/**
 * Where each packet checklist item that still needs work is done in the app. The checklist builder
 * records a structured target on the item (never parsed from its display text); this module turns it
 * into a link for the viewer's role, or into no link when that role cannot open the page.
 */
import type { Role } from "@prisma/client";
import { documentKind } from "../payors/evaluate";
import type { RuleType } from "../payors/types";
import { can } from "../permissions";
import { canSeeGroup } from "../sensitivity";
import type { ATTACHMENT_KINDS } from "./records";

export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** Payor rule types that appear on the checklist (the rest are audit checks on the plan page). */
export const CHECKLIST_RULE_TYPES = [
  "required_document",
  "outcome_measure_schedule",
  "signature_type",
  "event_trigger",
  "submission_channel",
] as const satisfies readonly RuleType[];
export type ChecklistRuleType = (typeof CHECKLIST_RULE_TYPES)[number];

/** Every kind of checklist row. A new kind needs a decision in CHECKLIST_LINK_DECISIONS. */
export const CHECKLIST_KINDS = [
  "plan_sections",
  "plan_values",
  "goal_graphs",
  "vbmapp_grid",
  "attachment",
  "rule:required_document",
  "rule:outcome_measure_schedule",
  "rule:signature_type",
  "rule:event_trigger",
  "rule:submission_channel",
  "payor_scope",
  "letter_requirement",
  "letter_deadline",
] as const;
export type ChecklistKind = (typeof CHECKLIST_KINDS)[number];

export type ChecklistTarget =
  | { to: "section"; sectionKey: string; ordinal: number; title: string; why: "approve" | "reapprove" }
  | { to: "plan" }
  | { to: "goal"; goalId: string | null }
  | { to: "assessments" }
  | {
      to: "attachment";
      attachmentKind: AttachmentKind;
      /** The payor's document name, prefilled as the title when the kind alone does not match it. */
      title?: string;
      /** The document is on file and only needs a manual check. */
      review?: true;
    }
  | { to: "insurance" };
export type ChecklistTargetType = ChecklistTarget["to"];

/**
 * The places a non-ok item of each kind may link to. An empty list is a deliberate "no link": the
 * evidence is not recorded anywhere in the app (manual checks against payor rules, letter text).
 */
export const CHECKLIST_LINK_DECISIONS: Record<ChecklistKind, readonly ChecklistTargetType[]> = {
  plan_sections: ["section"],
  plan_values: ["section"],
  goal_graphs: ["goal"],
  vbmapp_grid: ["assessments"],
  // Recorded attachments are always ok.
  attachment: [],
  // A document is recorded under the client's attachments; a plan-generated one lives on the plan or goals.
  "rule:required_document": ["attachment", "plan", "goal"],
  "rule:outcome_measure_schedule": ["assessments"],
  "rule:signature_type": [],
  // Only an event that occurred and requires a missing document has an in-app place.
  "rule:event_trigger": ["attachment", "plan", "goal"],
  "rule:submission_channel": [],
  payor_scope: ["insurance"],
  letter_requirement: [],
  letter_deadline: [],
};

/**
 * Where a document a payor rule names is recorded: matched on the rule's own document name.
 * Undefined for a payor's requirements reference, which is read (the payor document link), not attached.
 */
export function documentTarget(doc: string): ChecklistTarget | undefined {
  const kind = documentKind(doc);
  if (kind) return { to: "attachment", attachmentKind: kind as AttachmentKind };
  const n = doc.toLowerCase();
  if (/\bplan of care\b|\btreatment plan\b/.test(n)) return { to: "plan" };
  if (/\bupdated data\b|\bgraphs?\b/.test(n)) return { to: "goal", goalId: null };
  if (/\brequirements\b/.test(n)) return undefined;
  // Without a matching kind, an attachment satisfies the rule by its title (documentPresent).
  if (/\bform\b|\bcover (?:sheet|page)\b/.test(n))
    return { to: "attachment", attachmentKind: "payor_form", title: doc };
  return { to: "attachment", attachmentKind: "other", title: doc };
}

export type ChecklistLink = { label: string; href: string };

const KIND_NAMES: Record<AttachmentKind, string> = {
  diagnostic_evaluation: "diagnostic evaluation",
  iep: "IEP",
  ifsp: "IFSP",
  prior_evaluation: "prior evaluation",
  outcome_measure: "outcome measure",
  payor_form: "payor form",
  other: "document",
};

/** The in-app link for a target, or undefined when the role cannot open (or act on) that page. */
export function checklistLink(
  target: ChecklistTarget,
  ids: { planId: string; clientId: string },
  role: Role | null | undefined,
): ChecklistLink | undefined {
  switch (target.to) {
    case "section":
      if (!can(role, "plan:read")) return undefined;
      return {
        label: `Go to section ${target.ordinal}. ${target.title} (${target.why === "approve" ? "first not approved" : "values changed"})`,
        href: `/plans/${ids.planId}#section-${encodeURIComponent(target.sectionKey)}`,
      };
    case "plan":
      if (!can(role, "plan:read")) return undefined;
      return { label: "Go to the treatment plan", href: `/plans/${ids.planId}` };
    case "goal":
      // Goal data and graphs are clinical: auth coordinators see goal names only.
      if (!can(role, "client:read") || !canSeeGroup(role, "clinical")) return undefined;
      return target.goalId
        ? {
            label: "Go to the first goal without data",
            href: `/clients/${ids.clientId}/goals#goal-${target.goalId}`,
          }
        : { label: "Go to the client's goals", href: `/clients/${ids.clientId}/goals` };
    case "assessments":
      if (!can(role, "client:read")) return undefined;
      return { label: "Go to the client's assessments", href: `/clients/${ids.clientId}/assessments` };
    case "attachment": {
      if (!can(role, "document:manage")) return undefined;
      const name = KIND_NAMES[target.attachmentKind];
      if (target.review)
        return {
          label: `Review the ${name} under Attachments`,
          href: `/clients/${ids.clientId}/records#attachments`,
        };
      const title = target.title ? `&title=${encodeURIComponent(target.title)}` : "";
      return {
        label: `Record the ${name} under Attachments`,
        href: `/clients/${ids.clientId}/records?attach=${target.attachmentKind}${title}#attachments`,
      };
    }
    case "insurance":
      if (!can(role, "insurance:manage")) return undefined;
      return { label: "Go to the client's insurance", href: `/clients/${ids.clientId}/records#insurance` };
  }
}

/** A payor's own document, linked out only over http(s). */
export function payorDocumentLink(source: {
  name: string | null;
  url: string | null;
}): ChecklistLink | undefined {
  if (!source.url || !/^https?:\/\//i.test(source.url)) return undefined;
  return { label: `Payor document: ${source.name ?? "source"}`, href: source.url };
}
