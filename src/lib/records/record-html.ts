/**
 * The human-readable client record (the designated record set) for a right-of-access export.
 * Plain HTML for the PDF renderer: no scripts, no external resources. Everything on record is
 * shown, restricted intake history included: this is the family's own record.
 */
import { toDay } from "../dates";
import { INTAKE_FIELDS, isNa, valueOf, type IntakeAnswer } from "../intake/schema";
import { goalGraphSvg } from "../plan/graphs";
import { instantDay } from "../clock";
import { renderMilestonesGridSvg } from "../vbmapp/grid-svg";

type D = Date | null | undefined;

export type RecordData = {
  practiceName: string;
  timeZone: string | null | undefined;
  generatedOn: string;
  client: {
    firstName: string;
    lastName: string;
    preferredName: string | null;
    dob: Date;
    sex: string | null;
    serviceAddress: unknown;
    guardians: unknown;
    hasIep: boolean;
    events: string[];
    status: string;
    inactiveSince: D;
    inactiveReason: string | null;
    inactiveNote: string | null;
    createdAt: Date;
    diagnoses: {
      dsm5Code: string;
      dsm5Label: string;
      icd10Code: string;
      isPrimary: boolean;
      severity: string | null;
      evaluationDate: D;
      deficitAreas: string[];
    }[];
    payors: {
      priority: string;
      memberId: string;
      planName: string | null;
      planType: string;
      planState: string | null;
      secondaryDocsSigned: boolean;
      payor: { name: string };
    }[];
    benefitsChecks: {
      checkedOn: Date;
      method: string;
      referenceNumber: string | null;
      abaCovered: string;
      priorAuthRequired: string;
      planFunding: string;
      ageLimitYears: number | null;
      visitOrHourLimits: string | null;
      notes: string | null;
      payor: { name: string };
    }[];
    authorizations: {
      authNumber: string;
      kind: string;
      startDate: Date;
      endDate: Date;
      recommendedHoursPerWeek: number | null;
      payor: { name: string };
      units: { cptCode: string; approvedUnits: number; unitBasis: string }[];
    }[];
    sessions: {
      date: Date;
      startMinute: number;
      cptCode: string;
      units: number;
      providerRole: string;
      providerId: string | null;
      providerCredential: string | null;
      inPerson: boolean;
      authorization: { authNumber: string } | null;
    }[];
    intakes: { answers: unknown; status: string; submittedAt: D; updatedAt: Date }[];
    administrations: {
      adminNumber: number;
      testDate: D;
      verified: boolean;
      totals: unknown;
      scores: {
        level: number;
        domain: string;
        milestone: number;
        score: number;
        firstAdmin: number;
        carriedForward: boolean;
      }[];
    }[];
    letters: {
      filename: string;
      classification: string | null;
      status: string;
      createdAt: Date;
      confirmedAt: D;
    }[];
    attachments: {
      kind: string;
      title: string;
      documentDate: D;
      caregiverSigned: boolean;
      uploadedAt: Date;
    }[];
  };
  goals: {
    name: string;
    domain: string;
    category: string;
    measure: string;
    status: string;
    progressStatus: string;
    objectiveText: string;
    rationaleText: string;
    masteryAccuracyPct: number;
    masteryConsecutiveSessions: number;
    masteryInstructors: number;
    masterySettings: number;
    deficitArea: string | null;
    initiationWindow: string;
    linkedMilestones: unknown;
    sd: string;
    targetBehavior: string;
    dataCollection: string;
    prompting: string;
    teachingProcedure: string;
    phases: unknown;
    generalization: string;
    settings: unknown;
    barriers: string;
    introducedAt: D;
    projectedMasteryDate: D;
    baselineValue: number | null;
    baselineDate: D;
    discontinuedOn: D;
    discontinuedReason: string | null;
    flatExplanation: string | null;
    dataPoints: { date: Date; value: number; trials: number | null }[];
    phaseChanges: { date: Date; label: string }[];
  }[];
  assessments: {
    name: string;
    module: string | null;
    form: string | null;
    respondent: string | null;
    administeredOn: Date;
    administeredBy: string;
    status: string;
    notes: string | null;
    scores: { scaleKey: string; scaleName: string | null; value: number; possible: number | null }[];
    /** ABLLS-R item scores from a grid import (item codes and numbers only). */
    itemScores?: { itemCode: string; value: number; possible: number }[];
  }[];
  plans: {
    type: string;
    status: string;
    createdOn: string;
    finalizedAt: D;
    packetStatus: string | null;
    sections: {
      ordinal: number;
      title: string;
      state: string;
      approvedAt: D;
      text: string | null;
      frozen: boolean;
      notApplicableReason: string | null;
      restrictedStatement: string | null;
    }[];
    exports: { file: string; kind: string; sha256: string; createdAt: Date; included: boolean }[];
  }[];
};

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const day = (d: D) => (d ? toDay(d) : "");
const yesNo = (b: boolean) => (b ? "Yes" : "No");
const words = (s: string | null | undefined) => (s ? s.replace(/_/g, " ") : "");
const KNOWN_INTAKE_IDS = new Set(INTAKE_FIELDS.map((f) => f.id));

/** Any stored value as readable text (objects as "key: value" pairs). */
export function plain(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return typeof v === "boolean" ? yesNo(v) : String(v);
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join("; ");
  if (typeof v === "object")
    return Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${words(k)}: ${plain(x)}`)
      .filter((s) => !s.endsWith(": "))
      .join(", ");
  return String(v);
}

function table(headers: string[], rows: string[][], empty = "None on record."): string {
  if (!rows.length) return `<p class="muted">${empty}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

const kv = (rows: [string, string][]) =>
  `<table class="kv">${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("")}</table>`;

const paragraphs = (t: string) =>
  t
    .split(/\n{2,}/)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

function intakeAnswer(a: IntakeAnswer | undefined): string {
  if (!a) return "Not answered";
  if (isNa(a)) return "None / not applicable";
  return plain(valueOf(a)) || "None";
}

export function recordHtml(d: RecordData): string {
  const c = d.client;
  // A stored instant (not a date-only field): its day in the practice's zone, like everywhere else.
  const at = (x: D) => (x ? instantDay(x, d.timeZone) : "");
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const parts: string[] = [];

  parts.push(`<div class="page"><h1>Client record</h1>
    <p>${esc(d.practiceName)}. Copy of the client's record, prepared ${esc(d.generatedOn)} at the request of the client's family (right of access).</p>
    <p class="muted">Contents: demographics, guardians, insurance, diagnoses, authorizations, sessions, goals with data and graphs, assessments, intake answers, treatment plans as approved, payor letters and attachments. Session, goal data and assessment score tables are also included as CSV files; exported packets are included as the PDFs that were produced. manifest.json lists the SHA-256 of every file.</p></div>`);

  const guardians = (Array.isArray(c.guardians) ? c.guardians : []) as Record<string, unknown>[];
  parts.push(
    `<h2>Demographics</h2>${kv([
      ["First name", c.firstName],
      ["Last name", c.lastName],
      ["Preferred name", c.preferredName ?? ""],
      ["Date of birth", day(c.dob)],
      ["Sex", c.sex ?? ""],
      ["Service address", plain(c.serviceAddress)],
      ["Has an IEP", yesNo(c.hasIep)],
      ["Recorded events", c.events.map(words).join(", ")],
      ["Status", c.status],
      ["Inactive since", day(c.inactiveSince)],
      ["Reason inactive", words(c.inactiveReason)],
      ["Note while inactive", c.inactiveNote ?? ""],
      ["Record created", at(c.createdAt)],
    ])}`,
  );
  parts.push(
    `<h2>Guardians</h2>${table(
      ["Name", "Relationship", "Legal custody", "Can sign", "Other details"],
      guardians.map((g) => {
        const { name, relationship, legalCustody, canSign, ...rest } = g;
        return [plain(name), plain(relationship), yesNo(!!legalCustody), yesNo(!!canSign), plain(rest)];
      }),
    )}`,
  );
  parts.push(
    `<h2>Insurance</h2>${table(
      [
        "Payor",
        "Priority",
        "Member ID",
        "Plan name",
        "Plan type",
        "Plan state",
        "Secondary documents signed",
      ],
      c.payors.map((p) => [
        p.payor.name,
        p.priority,
        p.memberId,
        p.planName ?? "",
        words(p.planType),
        p.planState ?? "",
        yesNo(p.secondaryDocsSigned),
      ]),
    )}<h3>Benefits checks</h3>${table(
      [
        "Checked on",
        "Payor",
        "Method",
        "Reference",
        "ABA covered",
        "Prior auth",
        "Funding",
        "Age limit",
        "Limits",
        "Notes",
      ],
      c.benefitsChecks.map((b) => [
        day(b.checkedOn),
        b.payor.name,
        words(b.method),
        b.referenceNumber ?? "",
        words(b.abaCovered),
        words(b.priorAuthRequired),
        words(b.planFunding),
        b.ageLimitYears === null ? "" : String(b.ageLimitYears),
        b.visitOrHourLimits ?? "",
        b.notes ?? "",
      ]),
    )}`,
  );
  parts.push(
    `<h2>Diagnoses</h2>${table(
      ["DSM-5", "ICD-10", "Primary", "Severity", "Evaluation date", "Deficit areas"],
      c.diagnoses.map((x) => [
        `${x.dsm5Code} ${x.dsm5Label}`,
        x.icd10Code,
        yesNo(x.isPrimary),
        x.severity ?? "",
        day(x.evaluationDate),
        x.deficitAreas.join(", "),
      ]),
    )}`,
  );
  parts.push(
    `<h2>Authorizations</h2>${table(
      ["Number", "Payor", "Kind", "Start", "End", "Recommended hours per week", "Approved units"],
      c.authorizations.map((a) => [
        a.authNumber,
        a.payor.name,
        a.kind,
        day(a.startDate),
        day(a.endDate),
        a.recommendedHoursPerWeek === null ? "" : String(a.recommendedHoursPerWeek),
        a.units
          .map(
            (u) =>
              `${u.cptCode}: ${u.approvedUnits} per ${u.unitBasis === "auth" ? "authorization" : u.unitBasis}`,
          )
          .join("; "),
      ]),
    )}`,
  );
  parts.push(
    `<h2>Sessions (${c.sessions.length})</h2>${table(
      [
        "Date",
        "Start",
        "CPT",
        "Units",
        "Provider role",
        "Provider",
        "Credential",
        "In person",
        "Authorization",
      ],
      c.sessions.map((s) => [
        day(s.date),
        hhmm(s.startMinute),
        s.cptCode,
        String(s.units),
        s.providerRole,
        s.providerId ?? "",
        s.providerCredential ?? "",
        yesNo(s.inPerson),
        s.authorization?.authNumber ?? "",
      ]),
    )}`,
  );

  parts.push(`<h2>Goals</h2>`);
  if (!d.goals.length) parts.push(`<p class="muted">None on record.</p>`);
  for (const g of d.goals)
    parts.push(
      `<div class="goal"><h3>${esc(g.name)}</h3>${kv([
        ["Domain", g.domain],
        ["Category", g.category],
        ["Deficit area", g.deficitArea ?? ""],
        ["Linked milestones", plain(g.linkedMilestones)],
        ["Approval", g.status],
        ["Progress", words(g.progressStatus)],
        ["Initiation window", g.initiationWindow],
        ["Objective", g.objectiveText],
        ["Medical necessity", g.rationaleText],
        ["Discriminative stimulus (SD)", g.sd],
        ["Target behavior", g.targetBehavior],
        ["Data collection", g.dataCollection],
        ["Prompting", g.prompting],
        ["Teaching procedure", g.teachingProcedure],
        ["Phases", plain(g.phases)],
        [
          "Mastery criterion",
          `${g.masteryAccuracyPct}% across ${g.masteryConsecutiveSessions} consecutive sessions, ${g.masteryInstructors} instructor(s), ${g.masterySettings} setting(s)`,
        ],
        ["Generalization", g.generalization],
        ["Settings", plain(g.settings)],
        ["Barriers", g.barriers],
        ["Introduced", day(g.introducedAt)],
        ["Projected mastery", day(g.projectedMasteryDate)],
        ["Baseline", g.baselineValue === null ? "" : `${g.baselineValue} (${day(g.baselineDate)})`],
        ["Discontinued", g.discontinuedOn ? `${day(g.discontinuedOn)}: ${g.discontinuedReason ?? ""}` : ""],
        ["Progress note", g.flatExplanation ?? ""],
      ])}${goalGraphSvg({
        title: g.name,
        measure: g.measure,
        points: g.dataPoints.map((p) => ({ date: toDay(p.date), value: p.value })),
        phaseChanges: g.phaseChanges.map((p) => ({ date: toDay(p.date), label: p.label })),
        masteryPct: g.masteryAccuracyPct,
      })}${table(
        ["Date", "Value", "Trials"],
        g.dataPoints.map((p) => [day(p.date), String(p.value), p.trials === null ? "" : String(p.trials)]),
        "No data points.",
      )}${
        g.phaseChanges.length
          ? `<p class="muted">Phase changes: ${esc(g.phaseChanges.map((p) => `${day(p.date)} ${p.label}`).join("; "))}</p>`
          : ""
      }</div>`,
    );

  parts.push(`<h2>Assessments</h2>`);
  if (!d.assessments.length && !c.administrations.length) parts.push(`<p class="muted">None on record.</p>`);
  for (const a of d.assessments)
    parts.push(
      `<h3>${esc(a.name)}: ${esc(day(a.administeredOn))}</h3>${kv([
        ["Module / form", [a.module, a.form].filter(Boolean).join(" / ")],
        ["Respondent", a.respondent ?? ""],
        ["Administered by", a.administeredBy],
        ["Status", a.status],
        ["Notes", a.notes ?? ""],
      ])}${table(
        ["Scale", "Score", "Out of"],
        a.scores.map((s) => [
          s.scaleName ?? s.scaleKey,
          String(s.value),
          s.possible === null ? "" : String(s.possible),
        ]),
        "No scores.",
      )}${
        a.itemScores?.length
          ? `<p class="muted">Item scores (score of highest): ${esc(a.itemScores.map((i) => `${i.itemCode} ${i.value}/${i.possible}`).join(", "))}</p>`
          : ""
      }`,
    );
  for (const a of c.administrations)
    parts.push(`<h3>VB-MAPP administration ${a.adminNumber}${a.testDate ? `: ${esc(day(a.testDate))}` : ""}</h3>
      <p>${a.verified ? "Verified" : "Not verified"}. Totals: ${esc(plain(a.totals))}</p>${renderMilestonesGridSvg(
        a.scores.map((s) => ({
          level: s.level,
          domain: s.domain,
          milestone: s.milestone,
          score: s.score as 0.5 | 1,
          firstAdmin: s.firstAdmin,
          carriedForward: s.carriedForward,
        })),
        [{ adminNumber: a.adminNumber, label: `Admin ${a.adminNumber}` }],
      )}`);

  parts.push(`<h2>Intake answers</h2>`);
  if (!c.intakes.length) parts.push(`<p class="muted">No intake on record.</p>`);
  for (const intake of c.intakes) {
    const answers = (intake.answers ?? {}) as Record<string, IntakeAnswer>;
    parts.push(
      `<p class="muted">Intake ${esc(intake.status)}${intake.submittedAt ? `, submitted ${esc(at(intake.submittedAt))}` : ""}, last updated ${esc(at(intake.updatedAt))}.</p>${table(
        ["Group", "Question", "Answer"],
        [
          ...INTAKE_FIELDS.filter((f) => f.id in answers).map((f) => [
            f.group,
            f.label + (f.sensitivity === "restricted" ? " (restricted)" : ""),
            intakeAnswer(answers[f.id]),
          ]),
          // Answers stored under a question no longer asked are still on record.
          ...Object.keys(answers)
            .filter((k) => !KNOWN_INTAKE_IDS.has(k))
            .sort()
            .map((k) => ["Other", words(k), intakeAnswer(answers[k])]),
        ],
        "No answers recorded.",
      )}`,
    );
  }

  parts.push(`<h2>Treatment plans</h2>`);
  if (!d.plans.length) parts.push(`<p class="muted">None on record.</p>`);
  for (const p of d.plans) {
    parts.push(
      `<h3>${p.type === "reauth" ? "Reauthorization" : "Initial"} treatment plan, created ${esc(p.createdOn)}</h3><p class="muted">Status: ${esc(p.status)}${p.finalizedAt ? `, finalized ${esc(instantDay(p.finalizedAt, d.timeZone))}` : ""}. Packet: ${esc(p.packetStatus ?? "not exported")}. Sections are shown as the BCBA approved them; sections not yet approved are drafts and are not part of the approved record.</p>`,
    );
    for (const s of p.sections) {
      const head = `<h4>${s.ordinal}. ${esc(s.title)}</h4>`;
      if (s.state === "not_applicable")
        parts.push(
          `${head}<p>Not applicable${s.notApplicableReason ? `: ${esc(s.notApplicableReason)}` : ""}.</p>`,
        );
      else if (s.state === "approved" && s.text !== null)
        parts.push(
          `${head}${paragraphs(s.text)}${s.restrictedStatement ? `<p><em>Additional history (written by the BCBA):</em> ${esc(s.restrictedStatement).replace(/\n/g, "<br>")}</p>` : ""}<p class="muted">Approved by the BCBA ${s.approvedAt ? esc(instantDay(s.approvedAt, d.timeZone)) : ""}${s.frozen ? "" : " (values shown as currently on record)"}.</p>`,
        );
      else parts.push(`${head}<p class="muted">Not approved (${esc(s.state)}).</p>`);
    }
    if (p.exports.length)
      parts.push(
        `<p>Exported packets (attached):</p>${table(
          ["File", "Kind", "Exported", "SHA-256"],
          p.exports.map((e) => [
            e.included ? e.file : `${e.file} (not available)`,
            e.kind === "copy" ? "read-only copy" : "packet",
            instantDay(e.createdAt, d.timeZone),
            e.sha256,
          ]),
        )}`,
      );
  }

  parts.push(
    `<h2>Payor letters</h2>${table(
      ["File", "Classification", "Status", "Received", "Confirmed"],
      c.letters.map((l) => [
        l.filename,
        words(l.classification),
        l.status,
        at(l.createdAt),
        at(l.confirmedAt),
      ]),
    )}<h2>Attachments</h2>${table(
      ["Title", "Kind", "Document date", "Caregiver signed", "Uploaded"],
      c.attachments.map((a) => [
        a.title,
        words(a.kind),
        day(a.documentDate),
        yesNo(a.caregiverSigned),
        at(a.uploadedAt),
      ]),
    )}`,
  );

  return `<!doctype html><html><head><meta charset="utf-8"><title>Client record</title><style>
    body{font-family:Helvetica,Arial,sans-serif;font-size:10pt;color:#111;margin:0}
    .page{page-break-after:always}
    h1{font-size:18pt;margin:0 0 8px} h2{font-size:13pt;border-bottom:1px solid #999;margin-top:18px}
    h3{font-size:11pt;margin:12px 0 4px} h4{font-size:10.5pt;margin:10px 0 2px}
    .muted{color:#555;font-size:9pt}
    table{border-collapse:collapse;width:100%;font-size:8.5pt;margin:4px 0} td,th{border:1px solid #bbb;padding:2px 4px;text-align:left;vertical-align:top}
    table.kv th{width:28%}
    .goal{page-break-inside:avoid;margin-bottom:10px} svg{max-width:100%;height:auto}
  </style></head><body>${parts.join("\n")}</body></html>`;
}
