import { describe, expect, it } from "vitest";
import { withOrg } from "@/lib/db";
import { HttpError } from "@/lib/log";
import { clientDetail } from "@/lib/services/clients";
import { saveIntake } from "@/lib/services/misc";
import { createClient } from "@/lib/services/records";
import { AS_OF } from "../helpers/synthetic-eval";
import { ctxAs } from "../helpers/ctx";

const bcba = ctxAs("BCBA");

const fictional = (lastName: string) => ({
  firstName: "Robin",
  lastName,
  dob: "2021-04-02",
  serviceAddress: { line1: "1 Fiction Ln", city: "Example City", state: "GA", zip: "30000" },
  guardians: [{ name: "Pat Testcase", relationship: "mother", legalCustody: true, canSign: true }],
  fictional: true,
});

const stored = async (cid: string) =>
  (await withOrg(bcba, (tx) => tx.intake.findFirstOrThrow({ where: { clientId: cid } }))) as {
    id: string;
    status: string;
    answers: Record<string, unknown>;
  };

describe("intake saves replace the answers they cover", () => {
  it("a cleared answer is removed on the server and its safety flag goes away", async () => {
    const cid = (await createClient(bcba, fictional("Intakeclear"), AS_OF)).id;
    await saveIntake(bcba, cid, { inhaler: { value: true }, seizures: { value: true } }, false, AS_OF);
    let d = await clientDetail(bcba, cid, AS_OF);
    expect(d.safety.map((s) => s.label)).toEqual(expect.arrayContaining(["Inhaler", "Seizures"]));

    // The form unticks the inhaler answer: it sends the field as cleared (null).
    await saveIntake(bcba, cid, { inhaler: null, seizures: { value: true } }, false, AS_OF);
    expect((await stored(cid)).answers).not.toHaveProperty("inhaler");
    d = await clientDetail(bcba, cid, AS_OF);
    expect(d.safety.map((s) => s.label)).not.toContain("Inhaler");
    expect(d.safety.map((s) => s.label)).toContain("Seizures");

    // A field the payload does not name keeps its stored answer.
    await saveIntake(bcba, cid, { severe_allergy: { value: false } }, false, AS_OF);
    expect((await stored(cid)).answers).toHaveProperty("seizures");
  });

  it("records the changed and cleared fields (ids only) in the audit log", async () => {
    const cid = (await createClient(bcba, fictional("Intakeaudit"), AS_OF)).id;
    await saveIntake(bcba, cid, { inhaler: { value: true } }, false, AS_OF);
    await saveIntake(bcba, cid, { inhaler: null }, false, AS_OF);
    const id = (await stored(cid)).id;
    const rows = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({
        where: { action: "intake:save", entityId: id },
        orderBy: { createdAt: "asc" },
      }),
    );
    expect(rows.map((r) => r.meta)).toEqual([
      expect.objectContaining({ changedFields: ["inhaler"], clearedFields: [] }),
      expect.objectContaining({ changedFields: [], clearedFields: ["inhaler"] }),
    ]);
    // The meta never holds an answer.
    expect(JSON.stringify(rows.map((r) => r.meta))).not.toContain("true");
  });

  it("a draft keeps the well-formed answers and reports the half-finished ones", async () => {
    const cid = (await createClient(bcba, fictional("Intakehalf"), AS_OF)).id;
    const r = await saveIntake(
      bcba,
      cid,
      { inhaler: { value: true }, medications: { value: [{ name: "", dose: "", purpose: "" }] } },
      false,
      AS_OF,
    );
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatch(/^Current medications:/);
    expect((await stored(cid)).answers).toEqual({ inhaler: { value: true } });
  });

  it("a Submit that fails its checks still saves the draft", async () => {
    const cid = (await createClient(bcba, fictional("Intakesubmit"), AS_OF)).id;
    const err = await saveIntake(bcba, cid, { inhaler: { value: false } }, true, AS_OF).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(422);
    expect((err as HttpError).data).toEqual({ draftSaved: true });
    const s = await stored(cid);
    expect(s.answers).toEqual({ inhaler: { value: false } });
    expect(s.status).toBe("draft");
  });

  it("refuses unknown fields, cleared or not", async () => {
    const cid = (await createClient(bcba, fictional("Intakeunknown"), AS_OF)).id;
    await expect(saveIntake(bcba, cid, { nope: null }, false, AS_OF)).rejects.toThrow(/Unknown field/);
    await expect(saveIntake(bcba, cid, { nope: { value: 1 } }, false, AS_OF)).rejects.toThrow(
      /Unknown field/,
    );
  });
});
