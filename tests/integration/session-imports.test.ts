import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { db, withOrg } from "@/lib/db";
import { nameKey } from "@/lib/imports/session-rows";
import {
  commitSessionImport,
  previewSessionImport,
  sessionImports,
  undoSessionImport,
} from "@/lib/services/session-imports";
import { instantDay } from "@/lib/clock";
import { AS_OF, dataset } from "../helpers/synthetic-eval";
import { clientId, ctxAs, org } from "../helpers/ctx";

const bcba = ctxAs("BCBA");
const coord = ctxAs("AUTH_COORDINATOR");
const other = dataset.orgs[1]!;
const otherBcba = { orgId: other.id, userId: other.users[0]!.id, role: "BCBA" as const };

const file = (name: string) => ({
  filename: name,
  data: readFileSync(path.join(process.cwd(), "fixtures", "sessions", name)),
});
const cr = file("centralreach_sessions.csv");
const c2 = clientId("client2");
const c3 = clientId("client3");

const staffMatches = {
  [nameKey("Riley Sample")]: { role: "RBT" as const, code: "RBT-A" },
  [nameKey("Morgan Fictional")]: { role: "RBT" as const, code: "RBT-M" },
  [nameKey("Avery Sample")]: { role: "BCBA" as const, code: "BCBA-1" },
};
const clientMatches = { "id:SYN-CR-1002": c2, "id:SYN-CR-1003": c3 };

const imported: string[] = [];
afterAll(async () => {
  // Leave the shared test database as the seed made it (later test files count sessions).
  for (const id of imported) await undoSessionImport(bcba, id).catch(() => undefined);
});

describe("session import: preview", () => {
  it("detects the profile, suggests the mapping, and suggests clients and staff (never auto-confirmed)", async () => {
    const p = await previewSessionImport(bcba, cr, {}, AS_OF);
    expect(p.profile).toBe("centralreach");
    expect(p.mappingFrom).toBe("suggested");
    expect(p.problems).toEqual([]);
    expect(p.ignored).toEqual([{ header: "Notes", why: "notes are never imported" }]);
    expect(p.clients!.map((c) => [c.label, c.suggestion, c.via])).toEqual([
      ["Testchild, Bravo (SYN-CR-1002)", c2, "name"],
      ["Testchild, Charlie (SYN-CR-1003)", c3, "name"],
      ["Unknownchild, Echo (SYN-CR-1099)", null, null],
    ]);
    expect(p.staff!.map((s) => [s.label, s.suggestion.role, s.member])).toEqual([
      ["Riley Sample", "RBT", "Riley Sample (RBT)"],
      ["Morgan Fictional", "RBT", null],
      ["Avery Sample", "BCBA", "Avery Sample (BCBA)"],
    ]);
    // Rows are only checked once the person has confirmed the matches.
    expect(p.rows).toBeNull();
  });

  it("checks every row once matches are confirmed", async () => {
    const p = await previewSessionImport(bcba, cr, { clientMatches, staffMatches }, AS_OF);
    expect(p.counts).toEqual({ ready: 5, warning: 1, duplicate: 1, skipped: 2, unmatched: 1, error: 1 });
  });

  it("the auth coordinator may import; an RBT or a BCaBA may not", async () => {
    await expect(previewSessionImport(coord, cr, {}, AS_OF)).resolves.toMatchObject({
      profile: "centralreach",
    });
    await expect(previewSessionImport(ctxAs("RBT"), cr, {}, AS_OF)).rejects.toMatchObject({ status: 403 });
    await expect(previewSessionImport(ctxAs("BCaBA"), cr, {}, AS_OF)).rejects.toMatchObject({ status: 403 });
  });

  it("another practice's client cannot be chosen", async () => {
    const otherClient = other.clients[0]!.id;
    const p = await previewSessionImport(
      bcba,
      cr,
      { clientMatches: { "id:SYN-CR-1002": otherClient }, staffMatches },
      AS_OF,
    );
    const bravoRows = p.rows!.filter((r) => r.clientKey === "id:SYN-CR-1002" && r.status !== "skipped");
    expect(bravoRows.every((r) => r.status === "error" && r.clientId === null)).toBe(true);
  });
});

describe("session import: commit and undo", () => {
  it("imports ready rows in one transaction, each session sourced to the import and its row", async () => {
    const before = await withOrg(bcba, (tx) =>
      tx.serviceSession.count({ where: { clientId: { in: [c2, c3] } } }),
    );
    const r = await commitSessionImport(
      bcba,
      cr,
      { mapping: undefined, clientMatches, staffMatches },
      AS_OF,
    ).catch((e) => e);
    // The mapping must be confirmed (sent) first.
    expect(r).toMatchObject({ status: 422 });

    const p = await previewSessionImport(bcba, cr, {}, AS_OF);
    const done = await commitSessionImport(
      bcba,
      cr,
      { mapping: p.mapping, clientMatches, staffMatches },
      AS_OF,
    );
    imported.push(done.importId);
    expect(done.created).toBe(5);
    expect(done.month).toBe("2026-10");

    const sessions = await withOrg(bcba, (tx) =>
      tx.serviceSession.findMany({ where: { importId: done.importId }, orderBy: { sourceRow: "asc" } }),
    );
    expect(sessions.map((s) => s.sourceRow)).toEqual([2, 3, 4, 6, 7]);
    expect(sessions[0]).toMatchObject({
      clientId: c2,
      cptCode: "97153",
      startMinute: 930,
      units: 8,
      providerRole: "RBT",
      providerId: "RBT-A",
      inPerson: true,
    });
    expect(sessions.find((s) => s.sourceRow === 6)).toMatchObject({ cptCode: "97156", inPerson: false });
    expect(sessions.every((s) => s.authorizationId && s.importFingerprint)).toBe(true);
    const after = await withOrg(bcba, (tx) =>
      tx.serviceSession.count({ where: { clientId: { in: [c2, c3] } } }),
    );
    expect(after - before).toBe(5);

    const imp = await withOrg(bcba, (tx) =>
      tx.sessionImport.findUniqueOrThrow({ where: { id: done.importId } }),
    );
    expect(imp).toMatchObject({
      profile: "centralreach",
      format: "csv",
      status: "imported",
      rowCount: 11,
      createdCount: 5,
      duplicateCount: 1,
      skippedCount: 3,
      errorCount: 1,
      createdById: bcba.userId,
    });
    // Never the uploaded name: a neutral one.
    expect(imp.filename).toMatch(/^Session export \(\.csv\), uploaded \d{4}-\d{2}-\d{2}$/);
    expect(imp.fileSha256).toMatch(/^[0-9a-f]{64}$/);

    // The audit trail records counts and ids, never a name from the file.
    const events = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({ where: { entityId: done.importId, action: "session_import:commit" } }),
    );
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0]!.meta)).not.toMatch(/Testchild|Sample|Fictional|Unknownchild/);
    const writes = await withOrg(bcba, (tx) =>
      tx.auditEvent.findMany({
        where: { action: "write:createManyAndReturn", entityType: "ServiceSession" },
      }),
    );
    expect(
      writes.some((w) => sessions.every((s) => (w.meta as { ids?: string[] }).ids?.includes(s.id))),
    ).toBe(true);
  });

  it("the same file again: its rows are duplicates now, so nothing is imported", async () => {
    const p = await previewSessionImport(bcba, cr, { clientMatches, staffMatches }, AS_OF);
    expect(p.counts).toMatchObject({ ready: 0, duplicate: 6 });
    // The mapping and the confirmed client IDs were saved for the next time.
    expect(p.mappingFrom).toBe("saved");
    expect(p.clients!.slice(0, 2).map((c) => c.via)).toEqual(["client_id", "client_id"]);
    expect(p.staff!.every((s) => s.saved)).toBe(true);
    await expect(
      commitSessionImport(bcba, cr, { mapping: p.mapping, clientMatches, staffMatches }, AS_OF),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("a ticked duplicate or warning row is imported; a problem row never is", async () => {
    const p = await previewSessionImport(bcba, cr, {}, AS_OF);
    const done = await commitSessionImport(
      bcba,
      cr,
      { mapping: p.mapping, clientMatches, staffMatches, include: [8, 11] },
      AS_OF,
    );
    imported.push(done.importId);
    expect(done.created).toBe(1);
    const s = await withOrg(bcba, (tx) => tx.serviceSession.findMany({ where: { importId: done.importId } }));
    expect(s.map((x) => [x.sourceRow, x.units])).toEqual([[8, 6]]);
    await undoSessionImport(bcba, done.importId);
  });

  it("undo removes the import's sessions, keeps one changed since, and cannot run twice", async () => {
    const id = imported[0]!;
    const sessions = await withOrg(bcba, (tx) => tx.serviceSession.findMany({ where: { importId: id } }));
    // Someone corrects one imported session after the import.
    await withOrg(bcba, (tx) =>
      tx.serviceSession.update({ where: { id: sessions[0]!.id }, data: { units: 7 } }),
    );
    // Only the BCBA and the coordinator may undo.
    await expect(undoSessionImport(ctxAs("RBT"), id)).rejects.toMatchObject({ status: 403 });
    const r = await undoSessionImport(coord, id);
    expect(r).toEqual({ removed: 4, keptChanged: 1, keptInactive: 0 });
    const left = await withOrg(bcba, (tx) => tx.serviceSession.findMany({ where: { importId: id } }));
    expect(left.map((s) => s.id)).toEqual([sessions[0]!.id]);
    const imp = await withOrg(bcba, (tx) => tx.sessionImport.findUniqueOrThrow({ where: { id } }));
    expect(imp).toMatchObject({ status: "undone", undoneById: coord.userId, keptOnUndo: 1 });
    await expect(undoSessionImport(bcba, id)).rejects.toMatchObject({ status: 409 });
    const ev = await withOrg(bcba, (tx) =>
      tx.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "session_import:undo" } }),
    );
    expect(ev.meta).toMatchObject({ removed: 4, keptChanged: 1 });
    // The kept session stays a normal session; remove it so the dataset is as seeded.
    await withOrg(bcba, (tx) => tx.serviceSession.delete({ where: { id: sessions[0]!.id } }));
    const history = await sessionImports(bcba, { clientId: c2 });
    expect(history.find((h) => h.id === id)).toMatchObject({ status: "undone", remaining: 0 });
  });

  it("on a client's page a practice-wide import shows that client's sessions, in the practice's days", async () => {
    const p = await previewSessionImport(bcba, cr, {}, AS_OF);
    const done = await commitSessionImport(
      bcba,
      cr,
      { mapping: p.mapping, clientMatches, staffMatches },
      AS_OF,
    );
    try {
      const mine = await withOrg(bcba, (tx) =>
        tx.serviceSession.count({ where: { importId: done.importId, clientId: c3 } }),
      );
      const all = await withOrg(bcba, (tx) =>
        tx.serviceSession.count({ where: { importId: done.importId } }),
      );
      expect(mine).toBeLessThan(all);
      const [row] = (await sessionImports(bcba, { clientId: c3 })).filter((h) => h.id === done.importId);
      expect(row).toMatchObject({ scoped: false, remaining: all, clientRemaining: mine });
      const imp = await withOrg(bcba, (tx) =>
        tx.sessionImport.findUniqueOrThrow({ where: { id: done.importId } }),
      );
      // The day in the practice's zone (US Eastern, the default), not the UTC date.
      expect(row!.createdDay).toBe(instantDay(imp.createdAt, "America/New_York"));
      // The practice's own list has no per-client count.
      const [practiceRow] = (await sessionImports(bcba)).filter((h) => h.id === done.importId);
      expect(practiceRow!.clientRemaining).toBeNull();
    } finally {
      await undoSessionImport(bcba, done.importId);
    }
    const [undone] = (await sessionImports(bcba, { clientId: c3 })).filter((h) => h.id === done.importId);
    expect(undone!.undoneDay).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("from one client's Records page only that client's rows are imported", async () => {
    const p = await previewSessionImport(bcba, cr, { clientId: c2 }, AS_OF);
    const opts = {
      clientId: c2,
      mapping: p.mapping,
      clientMatches: { "id:SYN-CR-1002": c2, "id:SYN-CR-1003": null, "id:SYN-CR-1099": null },
      staffMatches,
    };
    const checked = await previewSessionImport(bcba, cr, opts, AS_OF);
    expect(checked.rows!.filter((r) => r.status === "ready").every((r) => r.clientId === c2)).toBe(true);
    const done = await commitSessionImport(bcba, cr, opts, AS_OF);
    imported.push(done.importId);
    expect(done.created).toBe(4);
    const imp = await withOrg(bcba, (tx) =>
      tx.sessionImport.findUniqueOrThrow({ where: { id: done.importId } }),
    );
    expect(imp.clientId).toBe(c2);
    await undoSessionImport(bcba, done.importId);
  });

  it("a file without a client column imports to the Records page's client only", async () => {
    const data = Buffer.from(
      "Date of Service,Start Time,End Time,CPT,Status\n10/20/2026,6:00 PM,7:00 PM,97156,Completed\n",
    );
    const upload = { filename: "export.csv", data };
    await expect(previewSessionImport(bcba, upload, {}, AS_OF)).resolves.toMatchObject({
      problems: ["Choose the column that says which client each session is for (name or client ID)"],
    });
    const p = await previewSessionImport(bcba, upload, { clientId: c2 }, AS_OF);
    expect(p.problems).toEqual([]);
    const opts = {
      clientId: c2,
      mapping: p.mapping,
      clientMatches: {},
      staffMatches: { "": { role: "by_code" as const, code: null } },
    };
    const done = await commitSessionImport(bcba, upload, opts, AS_OF);
    imported.push(done.importId);
    const s = await withOrg(bcba, (tx) =>
      tx.serviceSession.findFirstOrThrow({ where: { importId: done.importId } }),
    );
    expect(s).toMatchObject({
      clientId: c2,
      cptCode: "97156",
      units: 4,
      providerRole: "BCBA",
      providerId: null,
      sourceRow: 2,
    });
    await undoSessionImport(bcba, done.importId);
  });
});

describe("session import: staff, dates and long names", () => {
  const csv = (rows: string[]) =>
    ({
      filename: "export.csv",
      data: Buffer.from(
        ["Client,Date of Service,Start Time,End Time,CPT,Staff,Status", ...rows].join("\n") + "\n",
      ),
    }) as const;

  it("a named staff member the file gives no role hint for has no suggested role (never guessed by code)", async () => {
    const p = await previewSessionImport(
      bcba,
      csv(["Bravo Testchild,10/20/2026,3:00 PM,5:00 PM,97153,Sam Fictionalperson,Completed"]),
      {},
      AS_OF,
    );
    expect(p.staff!.map((s) => [s.label, s.suggestion.role])).toEqual([["Sam Fictionalperson", null]]);
  });

  it("a 97153 row needs a staff code (supervision is counted per technician); other codes don't", async () => {
    const upload = csv([
      "Bravo Testchild,10/20/2026,3:00 PM,5:00 PM,97153,Sam Fictionalperson,Completed",
      "Bravo Testchild,10/21/2026,3:00 PM,4:00 PM,97156,Avery Sample,Completed",
    ]);
    const first = await previewSessionImport(bcba, upload, {}, AS_OF);
    const opts = {
      mapping: first.mapping,
      clientMatches: { [first.clients![0]!.key]: c2 },
      staffMatches: {
        [nameKey("Sam Fictionalperson")]: { role: "RBT" as const, code: null },
        [nameKey("Avery Sample")]: { role: "BCBA" as const, code: null },
      },
    };
    const p = await previewSessionImport(bcba, upload, opts, AS_OF);
    const [direct, parent] = [p.rows!.find((r) => r.row === 2)!, p.rows!.find((r) => r.row === 3)!];
    expect(direct.status).toBe("error");
    expect(direct.messages.join(" ")).toMatch(/staff code/);
    expect(parent.messages.join(" ")).not.toMatch(/staff code/);
  });

  it("a date written as a UTC timestamp is refused with a plain reason, never moved to the UTC day", async () => {
    const upload = csv([
      "Bravo Testchild,2026-10-21T01:30:00Z,9:30 PM,10:30 PM,97156,Avery Sample,Completed",
    ]);
    const first = await previewSessionImport(bcba, upload, {}, AS_OF);
    const p = await previewSessionImport(
      bcba,
      upload,
      {
        mapping: first.mapping,
        clientMatches: { [first.clients![0]!.key]: c2 },
        staffMatches: { [nameKey("Avery Sample")]: { role: "BCBA" as const, code: "BCBA-1" } },
      },
      AS_OF,
    );
    expect(p.rows![0]).toMatchObject({ status: "error", date: null });
    expect(p.rows![0]!.messages.join(" ")).toMatch(/another time zone/);
  });

  it("a very long client name can still be matched (its key is accepted back)", async () => {
    const long = `${"Bravissimo".repeat(9)} Testchild`;
    const upload = csv([`${long},10/20/2026,3:00 PM,4:00 PM,97156,Avery Sample,Completed`]);
    const first = await previewSessionImport(bcba, upload, {}, AS_OF);
    const key = first.clients![0]!.key;
    expect(key.length).toBeGreaterThan(80);
    const p = await previewSessionImport(
      bcba,
      upload,
      {
        mapping: first.mapping,
        clientMatches: { [key]: c2 },
        staffMatches: { [nameKey("Avery Sample")]: { role: "BCBA" as const, code: "BCBA-1" } },
      },
      AS_OF,
    );
    expect(p.rows![0]!.clientId).toBe(c2);
  });
});

describe("session import: row-level security", () => {
  it("another practice sees none of this practice's imports, mappings or client ids, even with raw SQL", async () => {
    const mine = await withOrg(bcba, (tx) => tx.sessionImport.count());
    expect(mine).toBeGreaterThan(0);
    expect(await withOrg(bcba, (tx) => tx.sessionImportMapping.count())).toBeGreaterThan(0);
    expect(await withOrg(bcba, (tx) => tx.clientSourceId.count())).toBeGreaterThan(0);
    for (const t of ["session_import", "session_import_mapping", "client_source_id"]) {
      const rows = await withOrg(otherBcba, (tx) =>
        tx.$queryRawUnsafe<unknown[]>(`SELECT * FROM "${t}" WHERE org_id = '${org.id}'`),
      );
      expect(rows).toEqual([]);
      expect(await db().$queryRawUnsafe<unknown[]>(`SELECT * FROM "${t}"`)).toEqual([]);
    }
    expect(await sessionImports(otherBcba)).toEqual([]);
    await expect(undoSessionImport(otherBcba, imported[0]!)).rejects.toMatchObject({ status: 404 });
  });

  it("rejects writes into another practice", async () => {
    await expect(
      withOrg(otherBcba, (tx) =>
        tx.sessionImportMapping.create({ data: { orgId: org.id, profile: "generic", mapping: {} } }),
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      withOrg(otherBcba, (tx) =>
        tx.clientSourceId.create({
          data: { orgId: org.id, clientId: c2, profile: "generic", sourceId: "SYN-X" },
        }),
      ),
    ).rejects.toThrow();
  });

  it("a practice-level import is hidden from roles that see only their assigned clients", async () => {
    const practice = await withOrg(bcba, (tx) => tx.sessionImport.count({ where: { clientId: null } }));
    expect(practice).toBeGreaterThan(0);
    expect(await withOrg(ctxAs("RBT"), (tx) => tx.sessionImport.count({ where: { clientId: null } }))).toBe(
      0,
    );
  });
});
