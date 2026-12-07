import { mkdir, readFile, writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { extractText } from "unpdf";
import { MockProvider, setLlmProvider } from "@/lib/ai";
import { sha256 } from "@/lib/audit";
import { addDays } from "@/lib/dates";
import { withOrg } from "@/lib/db";
import { setClientStatus } from "@/lib/services/client-status";
import { EXPORT_DIR, exportPath } from "@/lib/services/packets";
import { approveSection, createPlan, editSection, planView, setSectionItem } from "@/lib/services/plans";
import {
  createRecordRequest,
  downloadRecordExport,
  markRecordRequestDelivered,
  produceRecordExport,
  recordAccessView,
  recordExportPath,
} from "@/lib/services/record-export";
import { AS_OF, dataset } from "../helpers/synthetic-eval";
import { clientId, ctxAs, org } from "../helpers/ctx";
import { readZip } from "../helpers/zip";

const bcba = ctxAs("BCBA");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const, isAdmin: true };
const pdfText = async (pdf: Buffer) =>
  (await extractText(new Uint8Array(pdf), { mergePages: true })).text as string;
afterEach(() => setLlmProvider(null));

const auditsSince = (action: string, entityId: string, since: Date) =>
  withOrg(bcba, (tx) =>
    tx.auditEvent.findMany({
      where: { action, entityId, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
    }),
  );

describe("right-of-access record requests", () => {
  it("are logged by the BCBA with a 30-day due date until delivered", async () => {
    const cid = clientId("client3");
    const since = new Date(Date.now() - 1000);
    const r = await createRecordRequest(
      bcba,
      cid,
      { requestedBy: "Pat Requester", requesterRelation: "parent", requestedOn: addDays(AS_OF, -5) },
      AS_OF,
    );
    let view = await recordAccessView(bcba, cid, AS_OF);
    expect(view.requests.find((x) => x.id === r.id)).toMatchObject({
      requestedBy: "Pat Requester",
      dueOn: addDays(AS_OF, 25),
      state: { status: "open", daysLeft: 25 },
    });

    await expect(
      createRecordRequest(
        bcba,
        cid,
        { requestedBy: "X", requesterRelation: "parent", requestedOn: addDays(AS_OF, 1) },
        AS_OF,
      ),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      createRecordRequest(
        bcba,
        cid,
        { requestedBy: " ", requesterRelation: "aunt", requestedOn: AS_OF },
        AS_OF,
      ),
    ).rejects.toThrow();
    await expect(
      markRecordRequestDelivered(
        bcba,
        cid,
        r.id,
        { deliveredOn: addDays(AS_OF, -6), method: "email" },
        AS_OF,
      ),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      markRecordRequestDelivered(bcba, cid, r.id, { deliveredOn: addDays(AS_OF, 1), method: "email" }, AS_OF),
    ).rejects.toMatchObject({ status: 422 });
    await markRecordRequestDelivered(bcba, cid, r.id, { deliveredOn: AS_OF, method: "portal" }, AS_OF);
    await expect(
      markRecordRequestDelivered(bcba, cid, r.id, { deliveredOn: AS_OF, method: "portal" }, AS_OF),
    ).rejects.toMatchObject({ status: 409 });
    view = await recordAccessView(bcba, cid, AS_OF);
    expect(view.requests.find((x) => x.id === r.id)!.state).toEqual({
      status: "delivered",
      deliveredOn: AS_OF,
    });

    // Audited without the requester's name.
    const rows = [
      ...(await auditsSince("record_request:create", cid, since)),
      ...(await auditsSince("record_request:delivered", cid, since)),
    ];
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows.map((x) => x.meta))).not.toContain("Pat Requester");
    expect(rows[1]!.meta).toMatchObject({ method: "portal", onTime: true });
  });

  it("are for the BCBA only: other roles get 403, another practice 404", async () => {
    const cid = clientId("client3");
    const input = { requestedBy: "Pat", requesterRelation: "guardian", requestedOn: AS_OF };
    for (const role of ["RBT", "BCaBA", "AUTH_COORDINATOR", "PARENT"] as const) {
      await expect(createRecordRequest(ctxAs(role), cid, input, AS_OF)).rejects.toMatchObject({
        status: 403,
      });
      await expect(recordAccessView(ctxAs(role), cid, AS_OF)).rejects.toMatchObject({ status: 403 });
      await expect(produceRecordExport(ctxAs(role), cid, {}, AS_OF)).rejects.toMatchObject({ status: 403 });
    }
    await expect(createRecordRequest(otherBcba, cid, input, AS_OF)).rejects.toMatchObject({ status: 404 });
    await expect(produceRecordExport(otherBcba, cid, {}, AS_OF)).rejects.toMatchObject({ status: 404 });
    await expect(recordAccessView(otherBcba, cid, AS_OF)).rejects.toMatchObject({ status: 404 });
    // The database refuses a row filed against another practice's client, whatever the code does.
    await expect(
      withOrg(otherBcba, (tx) =>
        tx.recordRequest.create({
          data: {
            orgId: other.id,
            clientId: cid,
            requestedBy: "x",
            requesterRelation: "other",
            requestedOn: new Date(`${AS_OF}T00:00:00Z`),
            dueOn: new Date(`${AS_OF}T00:00:00Z`),
          },
        }),
      ),
    ).rejects.toThrow(/not visible/);
  });
});

describe("client record export", () => {
  it("is a ZIP of the record PDF, CSVs, packet PDFs and a manifest of SHA-256 hashes; audited as a disclosure", async () => {
    setLlmProvider(new MockProvider());
    const cid = clientId("client1");
    const client = org.clients.find((c) => c.key === "client1")!;
    const since = new Date(Date.now() - 1000);

    // An approved section, and exported packet PDFs on record (one whose file is gone), each twice.
    const plan = await createPlan(bcba, cid, "reauth");
    await editSection(bcba, plan.id, "client_information", "Record export check for [Client].", AS_OF);
    const items = (await planView(bcba, plan.id, AS_OF)).sections.find(
      (s) => s.key === "client_information",
    )!.items;
    for (const i of items.filter((x) => x.status === null))
      await setSectionItem(bcba, plan.id, "client_information", i.key, "answered");
    await approveSection(bcba, plan.id, "client_information", AS_OF);
    const fakePdf = Buffer.from(`%PDF-1.4 synthetic packet ${plan.id}\n%%EOF\n`);
    const fakeSha = sha256(fakePdf);
    await mkdir(EXPORT_DIR, { recursive: true });
    await writeFile(exportPath(plan.id, fakeSha), fakePdf);
    await withOrg(bcba, (tx) =>
      tx.packetExport.createMany({
        data: [
          { orgId: org.id, planId: plan.id, sha256: fakeSha, kind: "packet", byteSize: fakePdf.length },
          // The same bytes exported twice (a double click): one file in the archive, not an error.
          { orgId: org.id, planId: plan.id, sha256: fakeSha, kind: "packet", byteSize: fakePdf.length },
          { orgId: org.id, planId: plan.id, sha256: "f".repeat(64), kind: "packet", byteSize: 1 },
          { orgId: org.id, planId: plan.id, sha256: "f".repeat(64), kind: "packet", byteSize: 1 },
        ],
      }),
    );

    const req = await createRecordRequest(
      bcba,
      cid,
      { requestedBy: "Requesting Guardian", requesterRelation: "guardian", requestedOn: AS_OF },
      AS_OF,
    );
    // Every goal program field and every intake answer is on record, even one no longer asked.
    const goal = await withOrg(bcba, (tx) =>
      tx.goal.findFirstOrThrow({ where: { clientId: cid }, orderBy: { ordinal: "asc" } }),
    );
    const intake = await withOrg(bcba, (tx) => tx.intake.findFirstOrThrow({ where: { clientId: cid } }));
    let out: Awaited<ReturnType<typeof produceRecordExport>>;
    try {
      await withOrg(bcba, async (tx) => {
        await tx.goal.update({
          where: { id: goal.id },
          data: {
            teachingProcedure: "Record teaching procedure check",
            barriers: "Record barriers check",
            settings: ["home", "clinic"],
            generalization: "Record generalization check",
          },
        });
        await tx.intake.update({
          where: { id: intake.id },
          data: {
            answers: {
              ...(intake.answers as object),
              retired_question: { value: "Record retired answer check" },
            },
          },
        });
      });
      out = await produceRecordExport(bcba, cid, { requestId: req.id }, AS_OF);
    } finally {
      await withOrg(bcba, async (tx) => {
        await tx.goal.update({
          where: { id: goal.id },
          data: {
            teachingProcedure: goal.teachingProcedure,
            barriers: goal.barriers,
            settings: goal.settings as string[],
            generalization: goal.generalization,
          },
        });
        await tx.intake.update({ where: { id: intake.id }, data: { answers: intake.answers as object } });
      });
    }
    expect(out.sha256).toBe(sha256(out.zip));
    const files = readZip(out.zip);
    const packetName = `packets/plan-${plan.id.slice(0, 8)}-packet-${fakeSha.slice(0, 12)}.pdf`;
    expect([...files.keys()].sort()).toEqual(
      [
        "record.pdf",
        "csv/sessions.csv",
        "csv/goal-data-points.csv",
        "csv/assessment-scores.csv",
        packetName,
        "manifest.json",
      ].sort(),
    );
    expect(files.get(packetName)!.equals(fakePdf)).toBe(true);

    // The manifest lists every other file with its hash and size, and what could not be included.
    const manifest = JSON.parse(files.get("manifest.json")!.toString("utf8"));
    expect(manifest.files.map((f: { name: string }) => f.name).sort()).toEqual(
      [...files.keys()].filter((n) => n !== "manifest.json").sort(),
    );
    for (const f of manifest.files as { name: string; sha256: string; bytes: number }[]) {
      expect(sha256(files.get(f.name)!)).toBe(f.sha256);
      expect(files.get(f.name)!.length).toBe(f.bytes);
    }
    expect(manifest.unavailable).toEqual([
      {
        name: `packets/plan-${plan.id.slice(0, 8)}-packet-${"f".repeat(12)}.pdf`,
        reason: "stored file not found",
      },
    ]);
    // No client information in the file names.
    for (const n of files.keys())
      expect(n).not.toMatch(new RegExp(`${client.firstName}|${client.lastName}`, "i"));

    // CSVs: every session, every data point.
    const counts = await withOrg(bcba, async (tx) => ({
      sessions: await tx.serviceSession.count({ where: { clientId: cid } }),
      points: await tx.goalDataPoint.count({ where: { goal: { clientId: cid } } }),
    }));
    const lines = (n: string) => files.get(n)!.toString("utf8").trim().split("\r\n");
    expect(lines("csv/sessions.csv")[0]).toBe(
      "date,start_time,cpt_code,units,provider_role,provider_id,provider_credential,in_person,authorization_number",
    );
    expect(lines("csv/sessions.csv")).toHaveLength(counts.sessions + 1);
    expect(lines("csv/goal-data-points.csv")).toHaveLength(counts.points + 1);
    expect(lines("csv/assessment-scores.csv").length).toBeGreaterThan(1);

    // The record: demographics, restricted intake history (the family's own record), approved text.
    const text = await pdfText(files.get("record.pdf")!);
    expect(text).toContain(client.lastName);
    expect(text).toContain("Custody arrangement (restricted)");
    expect(text).toContain("Joint legal custody");
    expect(text).toContain(`Record export check for ${client.preferredName ?? client.firstName}.`);
    expect(text).toMatch(/Sessions \(\d+\)/);
    for (const t of [
      "Record teaching procedure check",
      "Record barriers check",
      "home; clinic",
      "Record generalization check",
      "Record retired answer check",
    ])
      expect(text.replace(/\s+/g, " ")).toContain(t);

    // Stored, and audited as a disclosure with hashes only.
    const row = (await auditsSince("disclosure:record_export", cid, since)).at(-1)!;
    expect(row.meta).toMatchObject({ recordExportId: out.id, requestId: req.id, sha256: out.sha256 });
    expect((row.meta as { files: unknown[] }).files).toEqual(manifest.files);
    const metaText = JSON.stringify(row.meta);
    for (const s of [client.firstName, client.lastName, "Requesting Guardian", "Joint legal custody"])
      expect(metaText).not.toContain(s);
    const view = await recordAccessView(bcba, cid, AS_OF);
    expect(view.exports[0]).toMatchObject({ id: out.id, requestId: req.id, sha256: out.sha256 });

    // Download: checked against the stored hash, audited as a disclosure; a changed file is refused.
    expect((await downloadRecordExport(bcba, cid, out.id)).equals(out.zip)).toBe(true);
    expect(await auditsSince("disclosure:record_export_download", cid, since)).toHaveLength(1);
    await expect(downloadRecordExport(ctxAs("AUTH_COORDINATOR"), cid, out.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(downloadRecordExport(otherBcba, cid, out.id)).rejects.toMatchObject({ status: 404 });
    const file = recordExportPath(cid, out.sha256);
    const original = await readFile(file);
    await writeFile(file, Buffer.concat([original, Buffer.from("x")]));
    try {
      await expect(downloadRecordExport(bcba, cid, out.id)).rejects.toMatchObject({ status: 409 });
    } finally {
      await writeFile(file, original);
    }

    // A request id from another client is refused.
    const otherReq = await createRecordRequest(
      bcba,
      clientId("client3"),
      { requestedBy: "Someone", requesterRelation: "other", requestedOn: AS_OF },
      AS_OF,
    );
    await expect(produceRecordExport(bcba, cid, { requestId: otherReq.id }, AS_OF)).rejects.toMatchObject({
      status: 404,
    });
  }, 120_000);

  it("works for an inactive client", async () => {
    const cid = clientId("client3");
    await setClientStatus(bcba, cid, { status: "inactive", date: AS_OF, reason: "transferred" }, AS_OF);
    try {
      const out = await produceRecordExport(bcba, cid, {}, AS_OF);
      const text = await pdfText(readZip(out.zip).get("record.pdf")!);
      expect(text).toMatch(/Status\s+inactive/);
    } finally {
      await setClientStatus(bcba, cid, { status: "active" }, AS_OF);
    }
  }, 120_000);
});
