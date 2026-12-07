/** Reauth packet: checklist (payor rules + letter requirements), export to one ordered PDF, hand-off status. */
import { assertClientAccess } from "../access/clients";
import { goalNames } from "../goals/names";
import type { Prisma } from "@prisma/client";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { audit, sha256 } from "../audit";
import { withOrg, type OrgCtx } from "../db";
import { toDay, type Day } from "../dates";
import { renderTokens } from "../firewall";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";
import { buildSourcedContext, type PlanBundle } from "../plan/context";
import { goalGraphSvg } from "../plan/graphs";
import type { RuleResult, ScopeFinding } from "../payors/types";
import { renderMilestonesGridSvg } from "../vbmapp/grid-svg";
import { dayInZone } from "../time-format";
import { orgSettings } from "./clients";
import { evaluateClientRules } from "./payors";
import { GOAL_STATUS_LABEL, measureUnit, type GoalStatus } from "../plan/context";
import { isLegacyPlan, sectionDone } from "../plan/sections";
import {
  assertExportable,
  driftSummary,
  NOT_APPLICABLE_ITEM,
  planValueDrift,
  redactBundle,
  restrictedStatementOf,
} from "./plans";
import { parseFrozen, renderApprovedText, type SectionDrift } from "../plan/frozen";
import { loadPlanBundle } from "../plan/context";
import { assertPlanClientActive } from "./client-status";
import { historicalAsOf, historicalRuleResults } from "../inactive-view";
import {
  CHECKLIST_RULE_TYPES,
  checklistLink,
  documentTarget,
  payorDocumentLink,
  type ChecklistKind,
  type ChecklistLink,
  type ChecklistTarget,
} from "./checklist-links";
import type { Role } from "@prisma/client";

export type ChecklistItem = {
  key: string;
  kind: ChecklistKind;
  label: string;
  status: "ok" | "missing" | "warn" | "todo";
  source: "auto" | "payor_rule" | "letter";
  action?: string;
  done?: boolean;
  /** Lines shown under the item (outcome measures: last given and due dates). */
  notes?: string[];
  /** Where the work is done in the app, for an item that is not ok (src/lib/services/checklist-links.ts). */
  target?: ChecklistTarget;
  /** The payor's own document behind a rule, when it has a web address. */
  payorSource?: { name: string | null; url: string | null };
};

/** A checklist row with its links resolved for the viewer's role. */
export type ChecklistRow = ChecklistItem & { goTo?: ChecklistLink; payorDocument?: ChecklistLink };

/**
 * Links for the rows that still need work (ok and ticked-done rows get none). No role (an inactive
 * client's read-only packet) means no links.
 */
export function linkChecklist(
  items: ChecklistItem[],
  ids: { planId: string; clientId: string },
  role: Role | null,
): ChecklistRow[] {
  return items.map((i) => {
    if (i.status === "ok" || i.done || !role) return i;
    const goTo = i.target && checklistLink(i.target, ids, role);
    const payorDocument = i.payorSource && payorDocumentLink(i.payorSource);
    return { ...i, ...(goTo ? { goTo } : {}), ...(payorDocument ? { payorDocument } : {}) };
  });
}

export function buildChecklist(
  b: PlanBundle,
  results: RuleResult[],
  done: Record<string, boolean>,
  scope: ScopeFinding[] = [],
  drift: Map<string, SectionDrift> = new Map(),
): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  const sectionTarget = (s: (typeof b.plan.sections)[number], why: "approve" | "reapprove") =>
    ({ to: "section", sectionKey: s.key, ordinal: s.ordinal, title: s.title, why }) as const;
  const firstOpen = b.plan.sections.find((s) => !sectionDone(s.state));
  items.push({
    key: "auto:plan",
    kind: "plan_sections",
    label: "Treatment plan (all sections approved)",
    status: firstOpen ? "missing" : "ok",
    source: "auto",
    action: firstOpen ? "Approve every section" : undefined,
    ...(firstOpen ? { target: sectionTarget(firstOpen, "approve") } : {}),
  });
  const changedKeys = new Set([...drift].filter(([, d]) => d.status !== "unchanged").map(([k]) => k));
  const changed = changedKeys.size;
  const firstChanged = b.plan.sections.find((s) => changedKeys.has(s.key));
  if (changed)
    items.push({
      key: "auto:values",
      kind: "plan_values",
      label: `Values changed since approval in ${changed} ${changed === 1 ? "section" : "sections"}`,
      status: "missing",
      source: "auto",
      action: "Re-approve each changed section on the plan",
      ...(firstChanged ? { target: sectionTarget(firstChanged, "reapprove") } : {}),
    });
  const noData = b.goals.find((g) => !g.dataPoints.length);
  items.push({
    key: "auto:graphs",
    kind: "goal_graphs",
    label: `Progress graphs for ${b.goals.length} goal(s)`,
    status: noData ? "missing" : "ok",
    source: "auto",
    ...(noData ? { target: { to: "goal", goalId: noData.id } } : {}),
  });
  items.push({
    key: "auto:vbmapp",
    kind: "vbmapp_grid",
    label: "VB-MAPP Milestones grid",
    status: b.administrations.length ? "ok" : "missing",
    source: "auto",
    action: b.administrations.length ? undefined : "Import and verify a VB-MAPP",
    ...(b.administrations.length ? {} : { target: { to: "assessments" } }),
  });
  for (const a of b.client.attachments)
    items.push({
      key: `auto:att:${a.id}`,
      kind: "attachment",
      label: `Attachment: ${a.title}`,
      status: "ok",
      source: "auto",
    });
  for (const r of results) {
    const type = CHECKLIST_RULE_TYPES.find((t) => t === r.rule.type);
    if (!type || r.status === "n/a") continue;
    const missing = r.rawStatus === "fail";
    const key = `rule:${r.rule.id}`;
    const status = missing ? (r.rule.verified ? "missing" : "warn") : r.rawStatus === "warn" ? "todo" : "ok";
    items.push({
      key,
      kind: `rule:${type}`,
      label: r.message,
      status,
      source: "payor_rule",
      action: missing
        ? r.rule.source.url
          ? `Obtain from ${r.rule.source.name ?? "the payor"}`
          : "Obtain and attach"
        : r.rawStatus === "warn"
          ? "Manual check"
          : undefined,
      done: done[key],
      ...(r.schedule ? { notes: r.schedule } : {}),
      ...(status === "ok" ? {} : ruleTargets(type, r, noData?.id ?? null)),
    });
  }
  for (const f of scope)
    items.push({
      key: f.id,
      kind: "payor_scope",
      label: f.message,
      status: "warn",
      source: "payor_rule",
      action: "Check the client's insurance on Records",
      target: { to: "insurance" },
    });
  const letter = b.letters.find((l) => l.status === "confirmed");
  if (letter) {
    const ex = letter.extracted as {
      requirements?: string[];
      fields?: { field: string; value: unknown; verified: boolean }[];
    };
    (ex.requirements ?? []).forEach((req, i) => {
      const key = `letter:${letter.id}:${i}`;
      items.push({
        key,
        kind: "letter_requirement",
        label: `Letter requirement: ${req}`,
        status: done[key] ? "ok" : "todo",
        source: "letter",
        done: done[key],
      });
    });
    for (const f of (ex.fields ?? []).filter((x) => x.field === "deadline" && x.verified))
      items.push({
        key: `letter:${letter.id}:deadline`,
        kind: "letter_deadline",
        label: `Letter deadline: ${String(f.value)}`,
        status: "todo",
        source: "letter",
      });
  }
  return items;
}

/** Where a payor-rule row's work is done, from the rule's own parameters (never its message). */
function ruleTargets(
  type: (typeof CHECKLIST_RULE_TYPES)[number],
  r: RuleResult,
  firstGoalWithoutData: string | null,
): Pick<ChecklistItem, "target" | "payorSource"> {
  const { params, source } = r.rule;
  const param = (k: string) => (typeof params[k] === "string" ? (params[k] as string) : undefined);
  const requires = param("requires");
  const doc =
    type === "required_document"
      ? documentTarget(param("doc") ?? "document")
      : // Only an event that occurred and needs a missing document (required or recommended);
        // whether an event applies at all is a manual check.
        type === "event_trigger" && requires && r.documentOnFile === false
        ? documentTarget(requires)
        : undefined;
  const target: ChecklistTarget | undefined =
    type === "outcome_measure_schedule"
      ? { to: "assessments" }
      : doc?.to === "attachment" && r.documentOnFile
        ? // On file and only needs checking: review it, never record it again.
          { to: "attachment", attachmentKind: doc.attachmentKind, review: true }
        : doc?.to === "goal"
          ? { to: "goal", goalId: firstGoalWithoutData }
          : doc;
  return {
    ...(target ? { target } : {}),
    ...(source.url ? { payorSource: { name: source.name, url: source.url } } : {}),
  };
}

export async function packetView(ctx: OrgCtx, planId: string, asOf: Day) {
  // The packet is the payor submission: the roles that manage it (not BCaBAs or RBTs).
  requirePermission(ctx.role, "packet:manage");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    const b = await loadPlanBundle(tx, planId);
    // An inactive client's checklist is history: evaluated as of the inactive date, nothing due.
    const inactive = b.client.status === "inactive";
    const evalAsOf = inactive ? historicalAsOf(asOf, b.client.inactiveSince) : asOf;
    const evaluated = await evaluateClientRules(tx, b.client.id, evalAsOf, planId);
    const results = inactive
      ? historicalRuleResults(
          evaluated.results,
          b.client.inactiveSince ? toDay(b.client.inactiveSince) : null,
        )
      : evaluated.results;
    const done = ((b.plan.packet?.checklist as { done?: Record<string, boolean> } | null)?.done ??
      {}) as Record<string, boolean>;
    const drift = planValueDrift(b, buildSourcedContext(b, evalAsOf));
    const exports = await tx.packetExport.findMany({
      where: { planId },
      orderBy: { createdAt: "desc" },
      select: { id: true, sha256: true, kind: true, createdAt: true },
    });
    return {
      // The restricted-history statement stays BCBA only here too (src/lib/sensitivity.ts).
      bundle: redactBundle(ctx.role, b),
      inactive,
      checklist: linkChecklist(
        buildChecklist(b, results, done, evaluated.scope, inactive ? new Map() : drift),
        { planId, clientId: b.client.id },
        // An inactive client's packet is read-only: nothing to go and do.
        inactive ? null : ctx.role,
      ),
      drift: Object.fromEntries(drift),
      packet: b.plan.packet,
      /** Every exported PDF, newest first (each kept under its own hash). */
      exports,
    };
  });
}

export async function setChecklistDone(ctx: OrgCtx, planId: string, key: string, value: boolean) {
  requirePermission(ctx.role, "packet:manage");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    await assertPlanClientActive(tx, planId);
    const p = await tx.packet.upsert({ where: { planId }, create: { orgId: ctx.orgId, planId }, update: {} });
    const done = {
      ...(((p.checklist as { done?: Record<string, boolean> }) ?? {}).done ?? {}),
      [key]: value,
    };
    await tx.packet.update({ where: { id: p.id }, data: { checklist: { done } as Prisma.InputJsonValue } });
  });
}

/**
 * The BCBA's restricted-history statement, in the exported packet only (the payor receives the
 * whole plan); in the app it is shown to the BCBA alone. Written by the BCBA, never by the AI.
 */
function restrictedStatementHtml(items: unknown): string {
  const t = restrictedStatementOf(items);
  return t
    ? `<p class="bcba-statement"><em>Additional history (written by the BCBA):</em> ${esc(t).replace(/\n/g, "<br>")}</p>`
    : "";
}

function notApplicableReason(items: unknown): string | null {
  return (items as Record<string, { note?: string }> | null)?.[NOT_APPLICABLE_ITEM]?.note ?? null;
}

/** Dates, status, baseline, settings, and barriers from the goal record (system-filled, never AI). */
function goalRecordTable(g: PlanBundle["goals"][number]): string {
  const d = (x: Date | null) => (x ? toDay(x) : "not recorded");
  const rows: [string, string][] = [
    ["Status", GOAL_STATUS_LABEL[g.progressStatus as GoalStatus] ?? g.progressStatus],
    ["Date introduced", d(g.introducedAt)],
    ["Projected mastery", d(g.projectedMasteryDate)],
    [
      "Baseline",
      g.baselineLockedAt && g.baselineValue !== null
        ? `${Math.round(g.baselineValue * 10) / 10}${measureUnit(g.measure)} (recorded ${d(g.baselineDate)})`
        : "not locked",
    ],
  ];
  if (g.progressStatus === "discontinued" && g.discontinuedOn) {
    rows.push(["Discontinued on", d(g.discontinuedOn)]);
    if (g.discontinuedReason) rows.push(["Reason discontinued (BCBA)", g.discontinuedReason]);
  }
  const settings = (g.settings as string[] | null) ?? [];
  if (settings.length) rows.push(["Settings", settings.join(", ")]);
  if (g.barriers.trim()) rows.push(["Barriers", g.barriers]);
  return `<table class="goal-record">${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function packetHtml(b: PlanBundle, results: RuleResult[], asOf: Day): string {
  const sourced = buildSourcedContext(b, asOf);
  const c = b.client;
  // Approval is a stored instant: show the day it was in the practice's zone, not in UTC.
  const timeZone = orgSettings(b.org.settings).timeZone;
  const forms = results.filter(
    (r) => r.rule.type === "required_document" && /form|cover|request/i.test(String(r.rule.params.doc)),
  );
  // Every figure in the document with what it showed and its source. Approved sections show (and
  // list) the values frozen when the BCBA approved them; goals show live values.
  const sourceRows = new Map<string, { label: string; display: string; description: string }>();
  const render = (t: string) => {
    for (const m of t.matchAll(/\{\{([^}]+)\}\}/g)) {
      const v = sourced.get(m[1]!.trim());
      if (v)
        sourceRows.set(`${m[1]!.trim()}\u0000${v.display}`, {
          label: v.label,
          display: v.display,
          description: v.source.description,
        });
    }
    return renderTokens(t, sourced, "html");
  };
  const renderSection = (s: PlanBundle["plan"]["sections"][number]) => {
    const snap = s.state === "approved" ? parseFrozen(s.approvedValues) : null;
    if (!snap) return render(s.content);
    for (const [k, v] of Object.entries(snap))
      sourceRows.set(`${k}\u0000${v.display}`, {
        label: v.label,
        display: v.display,
        description: v.source.description,
      });
    return renderApprovedText(s.content, snap, sourced, "html");
  };
  const sections = b.plan.sections
    .map((s) =>
      s.state === "not_applicable"
        ? `<section><h2>${s.ordinal}. ${esc(s.title)}</h2><p>Not applicable to this request${notApplicableReason(s.items) ? `: ${esc(notApplicableReason(s.items)!)}` : ""}.</p></section>`
        : `<section><h2>${s.ordinal}. ${esc(s.title)}</h2>${renderSection(s)
            .split(/\n{2,}/)
            .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
            .join(
              "",
            )}${restrictedStatementHtml(s.items)}<p class="meta">Approved by BCBA ${s.approvedAt ? dayInZone(s.approvedAt, timeZone) : ""}</p></section>`,
    )
    .join("");
  // Plans written with the eleven-section structure export exactly as before.
  const legacy = isLegacyPlan(b.plan.sections.map((s) => s.key));
  // Goals are named, never numbered (the BCBA's decision).
  const names = goalNames(b.goals);
  const goals = b.goals
    .map(
      (g) =>
        `<div class="goal"><h3>${esc(names.get(g.id)!)}</h3><p>${render(g.objective)}</p><p class="rationale"><em>Medical necessity:</em> ${render(g.rationale)}</p>${legacy ? "" : goalRecordTable(g)}${g.flatExplanation ? `<p><em>Progress note:</em> ${esc(g.flatExplanation)}</p>` : ""}${goalGraphSvg({ title: names.get(g.id)!, measure: g.measure, points: g.dataPoints.map((p) => ({ date: toDay(p.date), value: p.value })), phaseChanges: g.phaseChanges.map((p) => ({ date: toDay(p.date), label: p.label })), masteryPct: g.masteryAccuracyPct })}</div>`,
    )
    .join("");
  const latest = b.administrations.at(-1);
  const grid = latest
    ? renderMilestonesGridSvg(
        latest.scores.map((s) => ({
          level: s.level,
          domain: s.domain,
          milestone: s.milestone,
          score: s.score as 0.5 | 1,
          firstAdmin: s.firstAdmin,
        })),
        b.administrations.map((a) => ({
          adminNumber: a.adminNumber,
          label: `Admin ${a.adminNumber}${a.testDate ? ` (${toDay(a.testDate)})` : ""}`,
        })),
      )
    : "<p>No verified VB-MAPP.</p>";
  const sources = [...sourceRows.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(
      ([, v]) => `<tr><td>${esc(v.label)}</td><td>${esc(v.display)}</td><td>${esc(v.description)}</td></tr>`,
    )
    .join("");
  const primary = c.payors.find((p) => p.priority === "primary");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Treatment plan</title><style>
    body{font-family:Helvetica,Arial,sans-serif;font-size:11pt;color:#111;margin:0}
    .page{page-break-after:always;padding:8px 0}
    h1{font-size:18pt;margin:0 0 8px} h2{font-size:13pt;border-bottom:1px solid #999;margin-top:18px} h3{font-size:11.5pt;margin-bottom:4px}
    .meta{color:#555;font-size:9pt} a.sourced{color:#111;text-decoration:underline dotted}
    table{border-collapse:collapse;width:100%;font-size:9pt} td,th{border:1px solid #bbb;padding:3px 5px;text-align:left}
    .goal{page-break-inside:avoid;margin-bottom:12px} svg{max-width:100%;height:auto}
    .placeholder{border:2px dashed #888;padding:16px;margin-top:12px}
  </style></head><body>
  <div class="page"><h1>${esc(b.org.name)}: ${b.plan.type === "reauth" ? "Reauthorization request" : "Initial treatment request"}</h1>
    <table><tr><th>Client</th><td>${esc(c.firstName)} ${esc(c.lastName)}</td></tr><tr><th>Date of birth</th><td>${toDay(c.dob)}</td></tr>
    <tr><th>Payor</th><td>${esc(primary?.payor.name ?? "")}</td></tr><tr><th>Member ID</th><td>${esc(primary?.memberId ?? "")}</td></tr>
    <tr><th>Authorization</th><td>${esc(b.auth?.authNumber ?? "")}</td></tr><tr><th>Prepared</th><td>${asOf}</td></tr></table>
    <div class="placeholder"><strong>Payor request form (placeholder).</strong> Payor PDF form filling is not automated in v1.0. Complete the official form:
      <ul>${forms.map((f) => `<li>${esc(String(f.rule.params.doc))}${f.rule.source.url ? `: ${httpsLink(f.rule.source.url)}` : " (obtain from the payor portal)"}</li>`).join("") || "<li>No payor form rule on file.</li>"}</ul></div>
    <p class="meta">Written against: ${(b.plan.payorDocVersions as { name: string; version: string }[]).map((d) => `${esc(d.name)} (${esc(d.version)})`).join("; ")}</p>
  </div>
  <div class="page"><h1>Treatment plan</h1>${sections}</div>
  <div class="page"><h1>Goals and progress graphs</h1>${goals}</div>
  <div class="page"><h1>VB-MAPP Milestones</h1>${grid}</div>
  <div class="page"><h1>Attachments</h1><ul>${c.attachments.map((a) => `<li>${esc(a.title)}${a.documentDate ? ` (${toDay(a.documentDate)})` : ""}</li>`).join("")}</ul>
    <h2>Sources for figures in this document</h2><table><tr><th>Value</th><th>Shown</th><th>Source</th></tr>${sources}</table></div>
  </body></html>`;
}

/** A rule's source link: an https URL becomes a link, anything else (javascript:, http:) is text only. */
export function httpsLink(url: string): string {
  let ok = false;
  try {
    ok = new URL(url).protocol === "https:";
  } catch {
    ok = false;
  }
  return ok ? `<a href="${esc(url)}">${esc(url)}</a>` : esc(url);
}

export const EXPORT_DIR = path.join(process.cwd(), "exports");

/**
 * Each export is kept under its own name (plan id plus content hash) and never overwritten, so the
 * copy sent to the payor survives a later export. The packet row's pdfSha256 names the current one.
 */
export const exportPath = (planId: string, sha: string) => path.join(EXPORT_DIR, `${planId}.${sha}.pdf`);

export const SUBMITTED_EXPORT_LOCKED =
  "This packet was submitted to the payor. Its PDF is kept as submitted and cannot be exported again; start a new plan to amend it.";

/** HTML to PDF in Chromium with scripts off and no network access (the document needs neither). */
export async function renderPdf(html: string): Promise<Buffer> {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.route("**/*", (r) => r.abort());
    await page.setContent(html, { waitUntil: "load" });
    return Buffer.from(
      await page.pdf({
        format: "Letter",
        margin: { top: "0.6in", bottom: "0.6in", left: "0.6in", right: "0.6in" },
        printBackground: true,
      }),
    );
  } finally {
    await browser.close();
  }
}

export const INACTIVE_COPY_NEEDS_APPROVAL =
  "This client is inactive, so the plan cannot be changed. Only a plan whose sections were all approved can be exported.";

/**
 * Export the packet PDF. Every export is kept (packet_export, one file per hash) and never
 * overwritten; a submitted packet cannot be exported again. Approved sections print the values
 * frozen at approval, and export is blocked while any live value differs (the drift check is
 * recorded in the audit row).
 *
 * An inactive client's plan, if every section was approved, exports as a read-only copy: printed
 * as approved, as of the inactive date, with nothing else changed (no new drafting, no status).
 */
export async function exportPacketPdf(
  ctx: OrgCtx,
  planId: string,
  asOf: Day,
): Promise<{ pdf: Buffer; sha256: string; exportId: string }> {
  requirePermission(ctx.role, "export:pdf");
  const out = await withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    const plan = await tx.plan.findUnique({
      where: { id: planId },
      select: { client: { select: { status: true, inactiveSince: true } } },
    });
    if (!plan) throw new HttpError(404, "Not found");
    const inactive = plan.client.status === "inactive";
    const existing = await tx.packet.findUnique({ where: { planId }, select: { status: true } });
    if (existing?.status === "submitted") throw new HttpError(409, SUBMITTED_EXPORT_LOCKED);

    let html: string;
    let drift: ReturnType<typeof driftSummary>;
    if (inactive) {
      const evalAsOf = historicalAsOf(asOf, plan.client.inactiveSince);
      const b = await loadPlanBundle(tx, planId);
      if (!b.plan.sections.every((s) => sectionDone(s.state)))
        throw new HttpError(409, INACTIVE_COPY_NEEDS_APPROVAL);
      const evaluated = await evaluateClientRules(tx, b.client.id, evalAsOf, planId);
      drift = driftSummary(planValueDrift(b, buildSourcedContext(b, evalAsOf)));
      html = packetHtml(b, evaluated.results, evalAsOf);
    } else {
      const ok = await assertExportable(tx, planId, asOf);
      drift = ok.drift;
      html = packetHtml(ok.bundle, ok.results, asOf);
    }
    const pdf = await renderPdf(html);
    const hash = sha256(pdf);
    const kind = inactive ? "copy" : "packet";
    const version = await tx.packetExport.create({
      data: {
        orgId: ctx.orgId,
        planId,
        sha256: hash,
        kind,
        byteSize: pdf.length,
        createdById: ctx.userId,
      },
    });
    let packetId: string | null = null;
    if (!inactive) {
      const packet = await tx.packet.upsert({
        where: { planId },
        create: { orgId: ctx.orgId, planId, status: "ready", pdfSha256: hash, exportedAt: new Date() },
        update: { status: "ready", pdfSha256: hash, exportedAt: new Date() },
      });
      packetId = packet.id;
      await tx.plan.update({ where: { id: planId }, data: { status: "finalized", finalizedAt: new Date() } });
    }
    await audit(tx, {
      action: "packet:export",
      entityType: "Plan",
      entityId: planId,
      meta: { sha256: hash, packetId, exportId: version.id, kind, drift },
    });
    return { pdf, sha256: hash, exportId: version.id };
  });
  // Written only after the export is committed, under a name of its own: a failed commit leaves
  // the earlier file and its hash as they were.
  await mkdir(EXPORT_DIR, { recursive: true });
  await writeFile(exportPath(planId, out.sha256), out.pdf, { flag: "wx" }).catch(
    (e: NodeJS.ErrnoException) => {
      // The same bytes exported twice: the file already holds them.
      if (e.code !== "EEXIST") throw e;
    },
  );
  return out;
}

/**
 * An exported PDF for a re-download (the packet of record, or `exportId`), checked against the hash
 * recorded at export. A missing file is null; a file whose bytes no longer match is refused and
 * audited (packet:integrity_failed). Every served copy is audited as a disclosure.
 */
export async function downloadPacketPdf(
  ctx: OrgCtx,
  planId: string,
  exportId?: string,
): Promise<Buffer | null> {
  requirePermission(ctx.role, "export:pdf");
  const found = await withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    const packet = await tx.packet.findUnique({ where: { planId } });
    if (exportId)
      return { packet, version: await tx.packetExport.findFirst({ where: { id: exportId, planId } }) };
    // By default, the packet of record: the export whose bytes the packet's status refers to (what
    // was, or will be, submitted). A read-only copy is never served by default; it is downloaded by
    // its own id. Without a recorded hash, the newest packet export.
    const ofRecord = packet?.pdfSha256
      ? await tx.packetExport.findFirst({
          where: { planId, kind: "packet", sha256: packet.pdfSha256 },
          orderBy: { createdAt: "desc" },
        })
      : null;
    const version =
      ofRecord ??
      (await tx.packetExport.findFirst({
        where: { planId, kind: "packet" },
        orderBy: { createdAt: "desc" },
      }));
    return { packet, version };
  });
  const { packet, version } = found;
  if (!version) throw new HttpError(404, "Not exported yet");
  let pdf: Buffer;
  try {
    pdf = await readFile(exportPath(planId, version.sha256));
  } catch {
    return null;
  }
  const actual = sha256(pdf);
  const meta = {
    packetId: packet?.id ?? null,
    exportId: version.id,
    kind: version.kind,
    sha256: version.sha256,
    status: packet?.status ?? null,
    submitted: packet?.status === "submitted" && packet.pdfSha256 === version.sha256,
  };
  if (actual !== version.sha256) {
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: "packet:integrity_failed",
        entityType: "Plan",
        entityId: planId,
        meta: { ...meta, actualSha256: actual },
      }),
    );
    throw new HttpError(
      409,
      "The stored PDF does not match the one exported. It was not sent; export it again or contact support.",
    );
  }
  await withOrg(ctx, (tx) =>
    audit(tx, { action: "disclosure:packet_download", entityType: "Plan", entityId: planId, meta }),
  );
  return pdf;
}

export async function markSubmitted(ctx: OrgCtx, planId: string) {
  requirePermission(ctx.role, "packet:manage");
  return withOrg(ctx, async (tx) => {
    await assertClientAccess(tx, ctx, "Plan", planId);
    await assertPlanClientActive(tx, planId);
    const p = await tx.packet.findUnique({ where: { planId } });
    if (!p || p.status !== "ready") throw new HttpError(409, "Export the packet before marking it submitted");
    await tx.packet.update({ where: { id: p.id }, data: { status: "submitted", submittedAt: new Date() } });
    await audit(tx, { action: "packet:submitted", entityType: "Plan", entityId: planId });
  });
}
