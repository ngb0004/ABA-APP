/**
 * Right of access (45 CFR 164.524). A family may ask for a copy of the client's record; the practice
 * has 30 days. The BCBA logs the request (who asked, when), produces the client record export (also
 * for an inactive client), and records when and how it was delivered.
 *
 * The export is a ZIP of: record.pdf (the designated record set, human-readable), CSV files for
 * sessions, goal data points and assessment scores, every exported packet PDF as sent, and
 * manifest.json with the SHA-256 of every other file. It is audited as a disclosure with the file
 * names and hashes only (never contents). File names inside the ZIP carry no client information.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { assertClientIdAccess } from "../access/clients";
import { audit, sha256 } from "../audit";
import { dayToDate, toDay, type Day } from "../dates";
import { withOrg, type OrgCtx, type Tx } from "../db";
import { goalNames } from "../goals/names";
import { historicalAsOf } from "../inactive-view";
import { HttpError } from "../log";
import { requirePermission } from "../permissions";
import { buildSourcedContext, loadClientData, loadPlanBundle } from "../plan/context";
import { parseFrozen, renderApprovedText } from "../plan/frozen";
import { recordHtml, type RecordData } from "../records/record-html";
import { toCsv } from "../records/csv";
import { recordRequestDue, recordRequestState } from "../records/request";
import { renderTokens } from "../firewall";
import { zipFiles } from "../zip";
import { assessmentCatalog, catalogType } from "../assessments/catalog";
import { EXPORT_DIR, exportPath, renderPdf } from "./packets";
import { orgSettings } from "./clients";
import { DaySchema } from "./records";
import { RESTRICTED_STATEMENT_ITEM, NOT_APPLICABLE_ITEM } from "./plans";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const assertUuid = (id: string) => {
  if (!UUID.test(id)) throw new HttpError(404, "Not found");
};

export const REQUESTER_RELATIONS = ["parent", "guardian", "other"] as const;
export const DELIVERY_METHODS = ["portal", "email", "mail", "in_person", "other"] as const;

export const RecordRequestInput = z
  .object({
    requestedBy: z.string().trim().min(1, "Say who asked").max(120, "Keep the name to 120 characters"),
    requesterRelation: z.enum(REQUESTER_RELATIONS, "Choose parent, guardian or other"),
    requestedOn: DaySchema,
  })
  .strict();

export const RecordDeliveredInput = z
  .object({
    deliveredOn: DaySchema,
    method: z.enum(DELIVERY_METHODS, "Choose how it was delivered"),
  })
  .strict();

export const RecordExportInput = z.object({ requestId: z.string().uuid().nullish() }).strict();

export const RECORD_EXPORT_DIR = path.join(EXPORT_DIR, "records");
export const recordExportPath = (clientId: string, sha: string) =>
  path.join(RECORD_EXPORT_DIR, `${clientId}.${sha}.zip`);

/**
 * The caller may see this client: its care-team rule, and the row itself (row-level security hides
 * another practice's client, so a miss is a 404 like any other).
 */
async function assertClientVisible(tx: Tx, ctx: OrgCtx, clientId: string) {
  await assertClientIdAccess(tx, ctx, clientId);
  if (!(await tx.client.findUnique({ where: { id: clientId }, select: { id: true } })))
    throw new HttpError(404, "Not found");
}

// ---------------------------------------------------------------- requests

export async function createRecordRequest(ctx: OrgCtx, clientId: string, input: unknown, asOf: Day) {
  requirePermission(ctx.role, "record:export");
  const v = RecordRequestInput.parse(input);
  if (v.requestedOn > asOf)
    throw new HttpError(422, `The request date cannot be in the future (today is ${asOf})`);
  assertUuid(clientId);
  return withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    const dueOn = recordRequestDue(v.requestedOn);
    const r = await tx.recordRequest.create({
      data: {
        orgId: ctx.orgId,
        clientId,
        requestedBy: v.requestedBy,
        requesterRelation: v.requesterRelation,
        requestedOn: dayToDate(v.requestedOn),
        dueOn: dayToDate(dueOn),
        createdById: ctx.userId,
      },
    });
    // The requester's name stays in the record, not the audit log.
    await audit(tx, {
      action: "record_request:create",
      entityType: "Client",
      entityId: clientId,
      meta: { requestId: r.id, relation: v.requesterRelation, requestedOn: v.requestedOn, dueOn },
    });
    return r;
  });
}

export async function markRecordRequestDelivered(
  ctx: OrgCtx,
  clientId: string,
  requestId: string,
  input: unknown,
  asOf: Day,
) {
  requirePermission(ctx.role, "record:export");
  const v = RecordDeliveredInput.parse(input);
  if (v.deliveredOn > asOf)
    throw new HttpError(422, `The delivery date cannot be in the future (today is ${asOf})`);
  assertUuid(clientId);
  assertUuid(requestId);
  return withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    const r = await tx.recordRequest.findFirst({ where: { id: requestId, clientId } });
    if (!r) throw new HttpError(404, "Not found");
    if (r.deliveredOn) throw new HttpError(409, "This request is already marked delivered");
    if (v.deliveredOn < toDay(r.requestedOn))
      throw new HttpError(422, "The delivery date cannot be before the request date");
    const updated = await tx.recordRequest.update({
      where: { id: r.id },
      data: { deliveredOn: dayToDate(v.deliveredOn), method: v.method },
    });
    const state = recordRequestState({ requestedOn: toDay(r.requestedOn), deliveredOn: null }, v.deliveredOn);
    await audit(tx, {
      action: "record_request:delivered",
      entityType: "Client",
      entityId: clientId,
      meta: {
        requestId: r.id,
        method: v.method,
        deliveredOn: v.deliveredOn,
        dueOn: toDay(r.dueOn),
        onTime: state.status !== "overdue",
      },
    });
    return updated;
  });
}

/** The client page's right-of-access panel: requests with their due dates, and the exports made. */
export async function recordAccessView(ctx: OrgCtx, clientId: string, asOf: Day) {
  requirePermission(ctx.role, "record:export");
  assertUuid(clientId);
  return withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    const [requests, exports] = await Promise.all([
      tx.recordRequest.findMany({ where: { clientId }, orderBy: { requestedOn: "desc" } }),
      tx.recordExport.findMany({
        where: { clientId },
        orderBy: { createdAt: "desc" },
        select: { id: true, requestId: true, sha256: true, byteSize: true, createdAt: true },
      }),
    ]);
    return {
      requests: requests.map((r) => ({
        id: r.id,
        requestedBy: r.requestedBy,
        requesterRelation: r.requesterRelation,
        requestedOn: toDay(r.requestedOn),
        dueOn: toDay(r.dueOn),
        deliveredOn: r.deliveredOn ? toDay(r.deliveredOn) : null,
        method: r.method,
        state: recordRequestState(
          { requestedOn: toDay(r.requestedOn), deliveredOn: r.deliveredOn ? toDay(r.deliveredOn) : null },
          asOf,
        ),
      })),
      exports,
    };
  });
}

// ---------------------------------------------------------------- the export

type ExportFile = { name: string; data: Buffer };

/** Everything in the designated record set, read in one transaction. */
async function loadRecord(tx: Tx, clientId: string, asOf: Day) {
  const client = await tx.client.findUniqueOrThrow({
    where: { id: clientId },
    include: {
      diagnoses: { orderBy: [{ isPrimary: "desc" }, { icd10Code: "asc" }] },
      payors: { include: { payor: true } },
      benefitsChecks: { include: { payor: true }, orderBy: { checkedOn: "asc" } },
      authorizations: { include: { units: true, payor: true }, orderBy: { startDate: "asc" } },
      sessions: { include: { authorization: true }, orderBy: [{ date: "asc" }, { startMinute: "asc" }] },
      intakes: true,
      goals: {
        include: { dataPoints: { orderBy: { date: "asc" } }, phaseChanges: { orderBy: { date: "asc" } } },
        orderBy: { ordinal: "asc" },
      },
      assessments: {
        include: { scores: true, itemScores: { orderBy: [{ section: "asc" }, { itemNumber: "asc" }] } },
        orderBy: { administeredOn: "asc" },
      },
      administrations: { include: { scores: true }, orderBy: { adminNumber: "asc" } },
      plans: {
        include: {
          sections: { orderBy: { ordinal: "asc" } },
          packet: true,
          exports: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { createdAt: "asc" },
      },
      letters: { orderBy: { createdAt: "asc" } },
      attachments: { orderBy: { uploadedAt: "asc" } },
    },
  });
  const org = await tx.org.findUniqueOrThrow({ where: { id: client.orgId } });
  // Goal text renders with today's values (as of the inactive date for an inactive client).
  const valuesAsOf = client.status === "inactive" ? historicalAsOf(asOf, client.inactiveSince) : asOf;
  const live = buildSourcedContext(await loadClientData(tx, clientId), valuesAsOf);
  // Each plan's approved text, as approved: from the values frozen at approval.
  const plans = [];
  for (const p of client.plans) {
    const planLive = buildSourcedContext(await loadPlanBundle(tx, p.id), valuesAsOf);
    plans.push({
      id: p.id,
      type: p.type,
      status: p.status,
      createdOn: toDay(p.createdOn),
      finalizedAt: p.finalizedAt,
      packetStatus: p.packet?.status ?? null,
      sections: p.sections.map((s) => {
        const items = (s.items ?? {}) as Record<string, { note?: string }>;
        let text: string | null = null;
        if (s.state === "approved") {
          try {
            text = renderApprovedText(s.content, parseFrozen(s.approvedValues), planLive, "text");
          } catch {
            text = s.content;
          }
        }
        return {
          ordinal: s.ordinal,
          title: s.title,
          state: s.state,
          approvedAt: s.approvedAt,
          text,
          frozen: !!parseFrozen(s.approvedValues),
          notApplicableReason: items[NOT_APPLICABLE_ITEM]?.note ?? null,
          restrictedStatement: items[RESTRICTED_STATEMENT_ITEM]?.note?.trim() || null,
        };
      }),
      exports: p.exports,
    });
  }
  const renderLive = (t: string) => {
    try {
      return renderTokens(t, live, "text");
    } catch {
      return t;
    }
  };
  return { client, org, plans, renderLive, valuesAsOf };
}

/**
 * Builds the export's files. Packet PDFs are included as exported, after their stored hash is
 * checked; one that is missing or altered is listed in the manifest instead.
 */
async function buildRecordFiles(ctx: OrgCtx, clientId: string, asOf: Day) {
  const rec = await withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    return loadRecord(tx, clientId, asOf);
  });
  const { client, org, plans, renderLive } = rec;
  const names = goalNames(client.goals);
  const catalog = assessmentCatalog();
  const assessmentName = (a: { typeKey: string; customName: string | null }) =>
    a.customName || catalogType(catalog, a.typeKey)?.name || a.typeKey;

  const packetFiles: ExportFile[] = [];
  const unavailable: { name: string; reason: string }[] = [];
  const packetNames = new Map<string, string>();
  for (const p of plans)
    for (const e of p.exports) {
      const name = `packets/plan-${p.id.slice(0, 8)}-${e.kind}-${e.sha256.slice(0, 12)}.pdf`;
      // The same bytes exported twice (a double click) are two rows and one file: each row lists
      // that file, which goes into the archive once.
      const seen = [...packetNames.values()].includes(name);
      packetNames.set(e.id, name);
      if (seen) continue;
      try {
        const pdf = await readFile(exportPath(p.id, e.sha256));
        if (sha256(pdf) !== e.sha256)
          unavailable.push({ name, reason: "stored file does not match its hash" });
        else packetFiles.push({ name, data: pdf });
      } catch {
        unavailable.push({ name, reason: "stored file not found" });
      }
    }

  const data: RecordData = {
    practiceName: org.name,
    timeZone: orgSettings(org.settings).timeZone,
    generatedOn: asOf,
    client,
    goals: client.goals.map((g) => ({
      ...g,
      name: names.get(g.id)!,
      objectiveText: renderLive(g.objective),
      rationaleText: renderLive(g.rationale),
      sd: renderLive(g.sd),
      targetBehavior: renderLive(g.targetBehavior),
      dataCollection: renderLive(g.dataCollection),
      prompting: renderLive(g.prompting),
      teachingProcedure: renderLive(g.teachingProcedure),
      generalization: renderLive(g.generalization),
    })),
    assessments: client.assessments.map((a) => ({ ...a, name: assessmentName(a) })),
    plans: plans.map((p) => ({
      ...p,
      exports: p.exports.map((e) => ({
        file: packetNames.get(e.id)!,
        kind: e.kind,
        sha256: e.sha256,
        createdAt: e.createdAt,
        included: packetFiles.some((f) => f.name === packetNames.get(e.id)),
      })),
    })),
  };
  const pdf = await renderPdf(recordHtml(data));

  const day = (d: Date | null | undefined) => (d ? toDay(d) : null);
  const hhmm = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const sessionsCsv = toCsv(
    [
      "date",
      "start_time",
      "cpt_code",
      "units",
      "provider_role",
      "provider_id",
      "provider_credential",
      "in_person",
      "authorization_number",
    ],
    client.sessions.map((s) => [
      day(s.date),
      hhmm(s.startMinute),
      s.cptCode,
      s.units,
      s.providerRole,
      s.providerId,
      s.providerCredential,
      s.inPerson,
      s.authorization?.authNumber ?? null,
    ]),
  );
  const dataCsv = toCsv(
    ["goal", "measure", "date", "value", "trials"],
    client.goals.flatMap((g) =>
      g.dataPoints.map((p) => [names.get(g.id)!, g.measure, day(p.date), p.value, p.trials]),
    ),
  );
  const scoresCsv = toCsv(
    [
      "source",
      "assessment",
      "administered_on",
      "status",
      "scale_key",
      "scale_name",
      "value",
      "possible",
      "level",
      "domain",
      "milestone",
    ],
    [
      ...client.assessments.flatMap((a) =>
        a.scores.map((s) => [
          "assessment",
          assessmentName(a),
          day(a.administeredOn),
          a.status,
          s.scaleKey,
          s.scaleName,
          s.value,
          s.possible,
          null,
          null,
          null,
        ]),
      ),
      // ABLLS-R item scores (grid imports): the item code in the milestone column's place.
      ...client.assessments.flatMap((a) =>
        a.itemScores.map((s) => [
          "assessment_item",
          assessmentName(a),
          day(a.administeredOn),
          a.status,
          s.section,
          null,
          s.value,
          s.possible,
          null,
          null,
          s.itemCode,
        ]),
      ),
      ...client.administrations.flatMap((a) =>
        [...a.scores]
          .sort((x, y) => x.level - y.level || x.domain.localeCompare(y.domain) || x.milestone - y.milestone)
          .map((s) => [
            "vbmapp",
            `VB-MAPP administration ${a.adminNumber}`,
            day(a.testDate),
            a.verified ? "verified" : "not verified",
            `${s.level}:${s.domain}:${s.milestone}`,
            null,
            s.score,
            1,
            s.level,
            s.domain,
            s.milestone,
          ]),
      ),
    ],
  );
  const files: ExportFile[] = [
    { name: "record.pdf", data: pdf },
    { name: "csv/sessions.csv", data: Buffer.from(sessionsCsv, "utf8") },
    { name: "csv/goal-data-points.csv", data: Buffer.from(dataCsv, "utf8") },
    { name: "csv/assessment-scores.csv", data: Buffer.from(scoresCsv, "utf8") },
    ...packetFiles,
  ];
  const manifestFiles = files.map((f) => ({ name: f.name, sha256: sha256(f.data), bytes: f.data.length }));
  const manifest = {
    kind: "client_record_export",
    generatedOn: asOf,
    hashAlgorithm: "SHA-256",
    files: manifestFiles,
    unavailable,
  };
  files.push({ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8") });
  return { files, manifest };
}

/** Produce the client record export (BCBA only; inactive clients included). */
export async function produceRecordExport(ctx: OrgCtx, clientId: string, input: unknown, asOf: Day) {
  requirePermission(ctx.role, "record:export");
  const v = RecordExportInput.parse(input ?? {});
  assertUuid(clientId);
  if (v.requestId) {
    const requestId = v.requestId;
    await withOrg(ctx, async (tx) => {
      await assertClientVisible(tx, ctx, clientId);
      if (!(await tx.recordRequest.findFirst({ where: { id: requestId, clientId } })))
        throw new HttpError(404, "Not found");
    });
  }
  const { files, manifest } = await buildRecordFiles(ctx, clientId, asOf);
  const zip = zipFiles(files);
  const hash = sha256(zip);
  const row = await withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    const r = await tx.recordExport.create({
      data: {
        orgId: ctx.orgId,
        clientId,
        requestId: v.requestId ?? null,
        sha256: hash,
        byteSize: zip.length,
        manifest: manifest as unknown as Prisma.InputJsonValue,
        createdById: ctx.userId,
      },
    });
    await audit(tx, {
      action: "disclosure:record_export",
      entityType: "Client",
      entityId: clientId,
      meta: {
        recordExportId: r.id,
        requestId: v.requestId ?? null,
        sha256: hash,
        bytes: zip.length,
        files: manifest.files,
        unavailable: manifest.unavailable,
      },
    });
    return r;
  });
  await mkdir(RECORD_EXPORT_DIR, { recursive: true });
  await writeFile(recordExportPath(clientId, hash), zip);
  return { id: row.id, sha256: hash, zip, manifest };
}

/** A produced export, checked against its stored hash and audited as a disclosure. */
export async function downloadRecordExport(ctx: OrgCtx, clientId: string, exportId: string): Promise<Buffer> {
  requirePermission(ctx.role, "record:export");
  assertUuid(clientId);
  assertUuid(exportId);
  const row = await withOrg(ctx, async (tx) => {
    await assertClientVisible(tx, ctx, clientId);
    return tx.recordExport.findFirst({ where: { id: exportId, clientId } });
  });
  if (!row) throw new HttpError(404, "Not found");
  let zip: Buffer;
  try {
    zip = await readFile(recordExportPath(clientId, row.sha256));
  } catch {
    throw new HttpError(404, "The export file is no longer available. Produce the export again.");
  }
  const meta = { recordExportId: row.id, requestId: row.requestId, sha256: row.sha256 };
  if (sha256(zip) !== row.sha256) {
    await withOrg(ctx, (tx) =>
      audit(tx, {
        action: "record_export:integrity_failed",
        entityType: "Client",
        entityId: clientId,
        meta: { ...meta, actualSha256: sha256(zip) },
      }),
    );
    throw new HttpError(
      409,
      "The stored export does not match the one produced. It was not sent; produce it again.",
    );
  }
  await withOrg(ctx, (tx) =>
    audit(tx, {
      action: "disclosure:record_export_download",
      entityType: "Client",
      entityId: clientId,
      meta,
    }),
  );
  return zip;
}
