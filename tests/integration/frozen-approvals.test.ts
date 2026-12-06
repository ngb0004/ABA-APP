import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { MockProvider, setLlmProvider } from "@/lib/ai";
import { withOrg } from "@/lib/db";
import { confirmLetter, uploadLetter } from "@/lib/services/letters";
import {
  downloadPacketPdf,
  exportPacketPdf,
  exportPath,
  markSubmitted,
  packetView,
} from "@/lib/services/packets";
import {
  approveGoal,
  approveSection,
  createPlan,
  draftSection,
  editSection,
  markSectionNotApplicable,
  planView,
  reopenSection,
  setSectionItem,
  updateGoal,
  VALUES_CHANGED_MESSAGE,
} from "@/lib/services/plans";
import { addDataPoint } from "@/lib/services/records";
import { setClientStatus } from "@/lib/services/client-status";
import { parseFrozen } from "@/lib/plan/frozen";
import { AS_OF } from "../helpers/synthetic-eval";
import { clientId, ctxAs } from "../helpers/ctx";
import { extractText } from "unpdf";

const bcba = ctxAs("BCBA");
const pdfText = async (pdf: Buffer) =>
  (await extractText(new Uint8Array(pdf), { mergePages: true })).text as string;
afterEach(() => setLlmProvider(null));

const audits = (action: string, entityId: string, since: Date) =>
  withOrg(bcba, (tx) =>
    tx.auditEvent.findMany({
      where: { action, entityId, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
    }),
  );

/** A reauth plan for client2 with every section approved and the pre-submission audit passing. */
async function exportablePlan() {
  setLlmProvider(new MockProvider());
  const cid = clientId("client2");
  const plan = await createPlan(bcba, cid, "reauth");
  const up = await uploadLetter(
    bcba,
    cid,
    "client2_cigna_approval.txt",
    readFileSync("fixtures/letters/client2_cigna_approval.txt"),
  );
  await confirmLetter(bcba, up.id);
  let v = await planView(bcba, plan.id, AS_OF);
  for (const s of v.sections) {
    if (s.key === "skill_acquisition_goals") continue;
    if (s.conditional) await markSectionNotApplicable(bcba, plan.id, s.key, "Not requested for this period");
    else if (s.bcbaOnly)
      await editSection(bcba, plan.id, s.key, "Written and signed by the supervising BCBA.", AS_OF);
    else await draftSection(bcba, plan.id, s.key, AS_OF);
  }
  const lead = v.goals.find((g) => g.category !== "caregiver" && g.measure === "percent")!;
  const summary = v.goals
    .filter((g) => g.category !== "caregiver")
    .map((g) => {
      const k = g.measure === "percent" ? "pct" : "rate";
      return `Goal ${g.ordinal}: from {{goal.${g.ordinal}.baseline_${k}}} to {{goal.${g.ordinal}.current_${k}}}.`;
    })
    .join("\n");
  await editSection(bcba, plan.id, "skill_acquisition_goals", summary, AS_OF);
  for (const g of v.goals) {
    if (g.ordinal === 3)
      await updateGoal(bcba, g.id, { flatExplanation: "Plateau explained; procedure revised." });
    await approveGoal(bcba, g.id);
  }
  v = await planView(bcba, plan.id, AS_OF);
  for (const s of v.sections) {
    if (s.state === "not_applicable") continue;
    for (const i of s.items.filter((x) => x.status === null))
      await setSectionItem(bcba, plan.id, s.key, i.key, "answered");
    await approveSection(bcba, plan.id, s.key, AS_OF);
  }
  v = await planView(bcba, plan.id, AS_OF);
  expect(v.blockers).toEqual([]);
  expect(v.exportable).toBe(true);
  return { cid, plan, lead };
}

describe("frozen approvals", () => {
  it("freeze values at approval, block export on drift, and keep every exported PDF", async () => {
    const since = new Date(Date.now() - 1000);
    const { cid, plan, lead } = await exportablePlan();
    const key = `goal.${lead.ordinal}.current_pct`;

    // Approval stored the values the section rendered, with their sources.
    let v = await planView(bcba, plan.id, AS_OF);
    const goalsSection = v.sections.find((s) => s.key === "skill_acquisition_goals")!;
    const snap = parseFrozen(goalsSection.approvedValues)!;
    expect(snap[key]).toMatchObject({ display: expect.any(String), source: expect.any(Object) });
    const approvedDisplay = snap[key]!.display;
    expect(goalsSection.drift).toEqual({ status: "unchanged", changes: [] });
    const approveRow = (await audits("section:approve", goalsSection.id, since)).at(-1)!;
    expect(approveRow.meta).toMatchObject({ valueKeys: Object.keys(snap).length });
    expect(JSON.stringify(approveRow.meta)).not.toContain(approvedDisplay);

    // A new data point changes the live value: the approved text still shows the approved figure,
    // the section reports old → new, and export is blocked.
    await addDataPoint(bcba, lead.id, { date: AS_OF, value: 100, trials: 10 }, AS_OF);
    v = await planView(bcba, plan.id, AS_OF);
    const drifted = v.sections.find((s) => s.key === "skill_acquisition_goals")!;
    expect(drifted.drift!.status).toBe("changed");
    const change = drifted.drift!.changes.find((c) => c.key === key)!;
    expect(change.old).toBe(approvedDisplay);
    expect(change.new).not.toBe(approvedDisplay);
    expect(drifted.html).toContain(`>${approvedDisplay}</a>`);
    expect(v.changedSections).toBeGreaterThan(0);
    expect(v.exportable).toBe(false);
    const pv = await packetView(bcba, plan.id, AS_OF);
    expect(pv.checklist.find((i) => i.key === "auto:values")).toMatchObject({ status: "missing" });
    await expect(exportPacketPdf(bcba, plan.id, AS_OF)).rejects.toMatchObject({
      status: 409,
      message: expect.stringMatching(/values changed since approval/i),
    });

    // Plain approval does not paper over it; only the BCBA's explicit re-approval does, and it keeps both.
    await expect(approveSection(bcba, plan.id, "skill_acquisition_goals", AS_OF)).rejects.toMatchObject({
      status: 409,
      message: VALUES_CHANGED_MESSAGE,
    });
    await expect(
      approveSection(ctxAs("AUTH_COORDINATOR"), plan.id, "skill_acquisition_goals", AS_OF, {
        acceptChangedValues: true,
      }),
    ).rejects.toMatchObject({ status: 403 });
    for (const s of v.sections.filter((x) => x.drift && x.drift.status !== "unchanged"))
      await approveSection(bcba, plan.id, s.key, AS_OF, { acceptChangedValues: true });
    v = await planView(bcba, plan.id, AS_OF);
    const reapproved = v.sections.find((s) => s.key === "skill_acquisition_goals")!;
    expect(parseFrozen(reapproved.approvedValues)![key]!.display).toBe(change.new);
    expect(v.exportable).toBe(true);
    const revision = await withOrg(bcba, (tx) =>
      tx.planSectionRevision.findFirstOrThrow({
        where: { sectionId: reapproved.id, kind: "reapprove" },
        orderBy: { createdAt: "desc" },
      }),
    );
    const vals = revision.values as {
      approved: Record<string, { display: string }>;
      previous: Record<string, { display: string }>;
    };
    expect(vals.previous[key]!.display).toBe(approvedDisplay);
    expect(vals.approved[key]!.display).toBe(change.new);
    const reRow = (await audits("section:reapprove", reapproved.id, since)).at(-1)!;
    expect(reRow.meta).toMatchObject({ changedKeys: expect.arrayContaining([key]), driftStatus: "changed" });

    // The export prints the approved values and records the drift check in its audit row.
    const first = await exportPacketPdf(bcba, plan.id, AS_OF);
    expect(await pdfText(first.pdf)).toContain(change.new!);
    const exportRow = (await audits("packet:export", plan.id, since)).at(-1)!;
    expect(exportRow.meta).toMatchObject({
      sha256: first.sha256,
      exportId: first.exportId,
      kind: "packet",
      drift: { changedSections: [] },
    });
    expect((exportRow.meta as { drift: { checkedSections: number } }).drift.checkedSections).toBeGreaterThan(
      0,
    );

    // An inactive client's approved plan exports as a read-only copy: nothing else changes.
    await setClientStatus(bcba, cid, { status: "inactive", date: AS_OF, reason: "transferred" }, AS_OF);
    let copy: Awaited<ReturnType<typeof exportPacketPdf>>;
    try {
      copy = await exportPacketPdf(bcba, plan.id, AS_OF);
      await expect(exportPacketPdf(ctxAs("RBT"), plan.id, AS_OF)).rejects.toMatchObject({ status: 403 });
    } finally {
      await setClientStatus(bcba, cid, { status: "active" }, AS_OF);
    }
    expect((await audits("packet:export", plan.id, since)).at(-1)!.meta).toMatchObject({
      kind: "copy",
      packetId: null,
    });
    const after = await packetView(bcba, plan.id, AS_OF);
    expect(after.packet).toMatchObject({ status: "ready", pdfSha256: first.sha256 });
    expect(after.exports.map((e) => e.id)).toEqual([copy.exportId, first.exportId]);

    // Every version is kept and served by id after its hash is checked; each download is a disclosure.
    expect((await downloadPacketPdf(bcba, plan.id, first.exportId))!.equals(first.pdf)).toBe(true);
    expect((await downloadPacketPdf(bcba, plan.id, copy.exportId))!.equals(copy.pdf)).toBe(true);
    expect(await readFile(exportPath(plan.id, first.sha256))).toEqual(first.pdf);
    const downloads = await audits("disclosure:packet_download", plan.id, since);
    expect(downloads.map((d) => (d.meta as { exportId: string }).exportId)).toEqual([
      first.exportId,
      copy.exportId,
    ]);

    // Submitted: never re-exported, and the database refuses to change its PDF hash.
    await markSubmitted(bcba, plan.id);
    // With no version asked for, the download is the submitted packet, never the newer copy.
    expect((await downloadPacketPdf(bcba, plan.id))!.equals(first.pdf)).toBe(true);
    expect((await audits("disclosure:packet_download", plan.id, since)).at(-1)!.meta).toMatchObject({
      exportId: first.exportId,
      kind: "packet",
      submitted: true,
    });
    await expect(exportPacketPdf(bcba, plan.id, AS_OF)).rejects.toMatchObject({ status: 409 });
    await expect(
      withOrg(bcba, (tx) =>
        tx.packet.update({ where: { planId: plan.id }, data: { pdfSha256: "0".repeat(64) } }),
      ),
    ).rejects.toThrow(/submitted packet/);
    // Export versions are append-only for every person's session: a delete removes nothing.
    const removed = await withOrg(bcba, (tx) => tx.packetExport.deleteMany({ where: { planId: plan.id } }));
    expect(removed.count).toBe(0);
    expect((await packetView(bcba, plan.id, AS_OF)).exports).toHaveLength(2);
  }, 240_000);

  it("reopening a section drops its frozen values; an inactive client's unapproved plan cannot be exported", async () => {
    setLlmProvider(new MockProvider());
    const cid = clientId("client1");
    const plan = await createPlan(bcba, cid, "reauth");
    await editSection(bcba, plan.id, "client_information", "[Client] is described here.", AS_OF);
    let v = await planView(bcba, plan.id, AS_OF);
    for (const i of v.sections
      .find((s) => s.key === "client_information")!
      .items.filter((x) => x.status === null))
      await setSectionItem(bcba, plan.id, "client_information", i.key, "answered");
    await approveSection(bcba, plan.id, "client_information", AS_OF);
    v = await planView(bcba, plan.id, AS_OF);
    expect(
      Object.keys(parseFrozen(v.sections.find((s) => s.key === "client_information")!.approvedValues)!),
    ).toEqual(["client.name"]);
    await reopenSection(bcba, plan.id, "client_information");
    v = await planView(bcba, plan.id, AS_OF);
    expect(v.sections.find((s) => s.key === "client_information")!.approvedValues).toBeNull();

    await setClientStatus(bcba, cid, { status: "inactive", date: AS_OF, reason: "transferred" }, AS_OF);
    try {
      await expect(exportPacketPdf(bcba, plan.id, AS_OF)).rejects.toMatchObject({
        status: 409,
        message: expect.stringMatching(/all approved/),
      });
    } finally {
      await setClientStatus(bcba, cid, { status: "active" }, AS_OF);
    }
  }, 120_000);
});
