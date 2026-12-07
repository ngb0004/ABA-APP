import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { readSessionTable, sessionFileFormat } from "@/lib/imports/session-file";
import {
  detectProfile,
  mappingProblems,
  neverImported,
  profileByKey,
  suggestMapping,
} from "@/lib/imports/session-profiles";
import {
  checkRows,
  countRows,
  matchClientByName,
  matchMemberByName,
  nameKey,
  parseRows,
  rowsToImport,
  staffCodeProblem,
  type CheckContext,
} from "@/lib/imports/session-rows";

const fixture = (name: string) => readFileSync(path.join(process.cwd(), "fixtures", "sessions", name));
const csv = (s: string) => Buffer.from(s, "utf8");

describe("reading a session export", () => {
  it("reads the CentralReach-like CSV: headers and every data row with its spreadsheet row number", () => {
    const t = readSessionTable("centralreach_sessions.csv", fixture("centralreach_sessions.csv"));
    expect(t.format).toBe("csv");
    expect(t.headers.slice(0, 4)).toEqual(["Client Id", "Client", "Date of Service", "Time Worked From"]);
    expect(t.rows).toHaveLength(11);
    expect(t.rows[0]!.row).toBe(2);
    expect(t.rows[0]!.cells[1]).toBe("Testchild, Bravo");
  });

  it("reads the generic workbook: skips the title line, turns date and time cells into text", () => {
    const t = readSessionTable("generic_sessions.xlsx", fixture("generic_sessions.xlsx"));
    expect(t.format).toBe("xlsx");
    expect(t.headers[0]).toBe("Patient Name");
    expect(t.rows[0]!.row).toBe(3);
    expect(t.rows[0]!.cells.slice(0, 4)).toEqual(["Charlie Testchild", "2026-10-19", "08:00", "10:00"]);
  });

  it("names repeated headers apart", () => {
    const t = readSessionTable(
      "x.csv",
      csv("Client,Date,Start,Units,Code,Date\nA B,2026-10-01,9:00,4,97153,x\n"),
    );
    expect(t.headers).toEqual(["Client", "Date", "Start", "Units", "Code", "Date (2)"]);
  });

  it("reads tab- and semicolon-separated files", () => {
    expect(readSessionTable("x.csv", csv("Client\tDate\tUnits\nA B\t2026-10-01\t4\n")).headers).toEqual([
      "Client",
      "Date",
      "Units",
    ]);
    expect(readSessionTable("x.csv", csv("Client;Date;Units\nA B;2026-10-01;4\n")).rows[0]!.cells[2]).toBe(
      "4",
    );
  });

  it("keeps formula-looking CSV cells as plain text (nothing is evaluated)", () => {
    const t = readSessionTable(
      "x.csv",
      csv('Client,Date,Start,Units,Code,Staff\nA B,=TODAY(),9:00,4,97153,"=HYPERLINK(""http://x"")"\n'),
    );
    expect(t.rows[0]!.cells[1]).toBe("=TODAY()");
    expect(t.rows[0]!.cells[5]).toBe('=HYPERLINK("http://x")');
  });

  it("refuses the wrong type, a mismatched name, empty files, and no header row", () => {
    expect(() => sessionFileFormat("x.pdf", csv("%PDF-1.4"))).toThrow(/\.csv or an Excel file/);
    expect(() => sessionFileFormat("x.xlsx", csv("a,b,c\n"))).toThrow(/do not match/);
    expect(() => sessionFileFormat("x.csv", Buffer.alloc(0))).toThrow(/empty/);
    expect(() => readSessionTable("x.csv", csv("hello\nworld\n"))).toThrow(/No header row/);
    expect(() => readSessionTable("x.csv", csv("Client,Date,Units\n"))).toThrow(/no sessions/);
  });

  it("refuses a file over 5 MB and more rows than the limit", () => {
    expect(() => sessionFileFormat("x.csv", Buffer.alloc(5 * 1024 * 1024 + 1, 0x41))).toThrow(/too large/);
    const many = "Client,Date,Units\n" + "A B,2026-10-01,4\n".repeat(5001);
    expect(() => readSessionTable("x.csv", csv(many))).toThrow(/Too many rows/);
  });

  it("reads .xlsm as data (macros are never loaded) and checks zip packages for bombs first", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Client", "Date", "Start", "Units", "CPT"],
        ["Bravo Testchild", "2026-10-01", "9:00", "4", "97153"],
      ]),
      "S",
    );
    const xlsm = XLSX.write(wb, { type: "buffer", bookType: "xlsm" }) as Buffer;
    expect(readSessionTable("export.xlsm", xlsm).rows).toHaveLength(1);

    // A zip whose one entry inflates to 50 MB of zeros.
    const big = deflateRawSync(Buffer.alloc(50 * 1024 * 1024));
    const name = Buffer.from("xl/workbook.xml");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(big.length, 18);
    local.writeUInt32LE(1000, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(Buffer.alloc(0)), 16);
    central.writeUInt32LE(big.length, 20);
    central.writeUInt32LE(1000, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    const cd = Buffer.concat([central, name]);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(30 + name.length + big.length, 16);
    const bomb = Buffer.concat([local, name, big, cd, end]);
    expect(() => sessionFileFormat("bomb.xlsx", bomb)).toThrow(/too large once unpacked/);
  });
});

describe("profiles and the column mapping", () => {
  const headersOf = (n: string) => readSessionTable(n, fixture(n)).headers;

  it("detects the CentralReach-like, Catalyst-like and generic layouts", () => {
    expect(detectProfile(headersOf("centralreach_sessions.csv")).profile.key).toBe("centralreach");
    expect(detectProfile(headersOf("catalyst_sessions.csv")).profile.key).toBe("catalyst");
    expect(detectProfile(headersOf("generic_sessions.xlsx")).profile.key).toBe("generic");
  });

  it("suggests a mapping from synonyms, never maps notes, and leaves out unknown columns", () => {
    const h = headersOf("centralreach_sessions.csv");
    const m = suggestMapping(profileByKey("centralreach")!, h);
    expect(m).toMatchObject({
      clientId: "Client Id",
      clientName: "Client",
      date: "Date of Service",
      start: "Time Worked From",
      end: "Time Worked To",
      serviceCode: "Procedure Code",
      units: "Units",
      provider: "Provider",
      credential: "Provider Credential",
      location: "Location",
      status: "Appointment Status",
    });
    expect(Object.values(m)).not.toContain("Notes");
    expect(mappingProblems(m, h, false)).toEqual([]);

    const g = headersOf("generic_sessions.xlsx");
    expect(suggestMapping(profileByKey("generic")!, g)).toMatchObject({
      clientName: "Patient Name",
      date: "Service Date",
      start: "Start Time",
      end: "End Time",
      minutes: "Minutes",
      serviceCode: "CPT Code",
      provider: "Staff",
      location: "Place of Service",
      status: "Status",
    });
  });

  it("a saved mapping wins where the file has its columns", () => {
    const h = ["Kid", "When", "From", "Code", "Units"];
    const m = suggestMapping(profileByKey("generic")!, h, { clientName: "Kid", date: "When", start: "From" });
    expect(m).toMatchObject({
      clientName: "Kid",
      date: "When",
      start: "From",
      serviceCode: "Code",
      units: "Units",
    });
  });

  it("notes, birth dates and insurance IDs are never imported", () => {
    for (const h of [
      "Notes",
      "Session Notes",
      "Progress Note",
      "Comments",
      "DOB",
      "Date of Birth",
      "Member ID",
    ])
      expect(neverImported(h)).not.toBeNull();
    expect(neverImported("Units")).toBeNull();
    expect(
      mappingProblems({ clientName: "Client", date: "Notes" }, ["Client", "Notes"], false).join(" "),
    ).toMatch(/never imported/);
  });

  it("says what the mapping still needs", () => {
    const p = mappingProblems({}, ["A"], false);
    expect(p).toEqual([
      "Choose the column with the date of service",
      "Choose the column with the service code (CPT)",
      "Choose the column with the start time",
      "Choose a column with the units, the end time, or the duration",
      "Choose the column that says which client each session is for (name or client ID)",
    ]);
    // From one client's Records page a client column is optional.
    expect(mappingProblems({}, ["A"], true)).not.toContain(
      "Choose the column that says which client each session is for (name or client ID)",
    );
  });
});

describe("matching", () => {
  const clients = [
    { id: "a", firstName: "Alpha", lastName: "Testchild", preferredName: null, status: "active" },
    { id: "b", firstName: "Bravo", lastName: "Testchild", preferredName: "Bee", status: "active" },
  ];
  it("matches a client by name in either order, or by preferred name; never guesses between two", () => {
    expect(nameKey("Testchild, Bravo")).toBe(nameKey("Bravo Testchild"));
    expect(matchClientByName("Testchild, Bravo", clients).suggestion).toBe("b");
    expect(matchClientByName("Bee Testchild", clients).suggestion).toBe("b");
    const none = matchClientByName("Echo Testchild", clients);
    expect(none.suggestion).toBeNull();
    expect(none.candidates).toEqual(["a", "b"]);
  });

  it("matches staff to a team member by name, ignoring credentials", () => {
    const members = [{ name: "Riley Sample, RBT", role: "RBT" }];
    expect(matchMemberByName("Riley Sample", members)?.role).toBe("RBT");
    expect(matchMemberByName("Sample, Riley", members)?.role).toBe("RBT");
    expect(matchMemberByName("Morgan Fictional", members)).toBeNull();
  });

  it("staff codes are short codes that agree with the role", () => {
    expect(staffCodeProblem("RBT-A", "RBT")).toBeNull();
    expect(staffCodeProblem("BCBA-1", "RBT")).toMatch(/looks like a BCBA code/);
    expect(staffCodeProblem("Riley Sample", "RBT")).toMatch(/no names/);
    expect(staffCodeProblem("=1+1", "RBT")).toMatch(/no names/);
  });
});

describe("checking rows (the CentralReach-like sample)", () => {
  const t = readSessionTable("centralreach_sessions.csv", fixture("centralreach_sessions.csv"));
  const mapping = suggestMapping(profileByKey("centralreach")!, t.headers);
  const parsed = parseRows(t, mapping);
  const ctx: CheckContext = {
    scopeClientId: null,
    clientMatches: { "id:SYN-CR-1002": "c2", "id:SYN-CR-1003": "c3" },
    staffMatches: {
      [nameKey("Riley Sample")]: { role: "RBT", code: "RBT-A" },
      [nameKey("Morgan Fictional")]: { role: "RBT", code: "RBT-M" },
      [nameKey("Avery Sample")]: { role: "BCBA", code: "BCBA-1" },
    },
    clients: new Map([
      ["c2", { id: "c2", firstName: "Bravo", lastName: "Testchild", preferredName: null, status: "active" }],
      [
        "c3",
        { id: "c3", firstName: "Charlie", lastName: "Testchild", preferredName: null, status: "active" },
      ],
    ]),
    auths: [
      {
        id: "auth2",
        clientId: "c2",
        startDate: "2026-05-22",
        endDate: "2026-11-19",
        codes: ["97151", "97153", "97155", "97156"],
      },
      {
        id: "auth3",
        clientId: "c3",
        startDate: "2026-05-12",
        endDate: "2026-11-09",
        codes: ["97151", "97153", "97155", "97156"],
      },
    ],
    existing: [],
    asOf: "2026-10-29",
  };

  it("groups rows by client and staff for matching", () => {
    expect(parsed.clients.map((c) => c.label)).toEqual([
      "Testchild, Bravo (SYN-CR-1002)",
      "Testchild, Charlie (SYN-CR-1003)",
      "Unknownchild, Echo (SYN-CR-1099)",
    ]);
    expect(parsed.staff.map((s) => [s.label, s.roleHint])).toEqual([
      ["Riley Sample", "RBT"],
      ["Morgan Fictional", "RBT"],
      ["Avery Sample", "BCBA"],
    ]);
  });

  it("gives every row a status with the reason", () => {
    const checked = checkRows(parsed.rows, ctx);
    const by = Object.fromEntries(checked.map((c) => [c.row, c]));
    expect(checked.map((c) => [c.row, c.status])).toEqual([
      [2, "ready"],
      [3, "ready"],
      [4, "ready"],
      [5, "skipped"],
      [6, "ready"],
      [7, "ready"],
      [8, "warning"],
      [9, "duplicate"],
      [10, "unmatched"],
      [11, "error"],
      [12, "skipped"],
    ]);
    expect(by[2]).toMatchObject({
      date: "2026-10-05",
      startMinute: 930,
      minutes: 120,
      units: 8,
      unitsFrom: "file",
      cptCode: "97153",
      providerRole: "RBT",
      providerId: "RBT-A",
      inPerson: true,
      authorizationId: "auth2",
    });
    expect(by[6]).toMatchObject({ inPerson: false, cptCode: "97156" });
    expect(by[8]!.messages[0]).toBe("6 billed units for 120 minutes (15-minute units give 8)");
    expect(by[9]!.messages[0]).toBe("Repeats row 7 (same client, date, start time and code)");
    expect(by[11]!.messages).toContain("No authorization for 97158 covers 2026-10-07");
    expect(by[5]!.messages[0]).toMatch(/Status "Cancelled"/);
    expect(countRows(checked)).toEqual({
      ready: 5,
      warning: 1,
      duplicate: 1,
      skipped: 2,
      unmatched: 1,
      error: 1,
    });
    expect(rowsToImport(checked, []).map((c) => c.row)).toEqual([2, 3, 4, 6, 7]);
    expect(rowsToImport(checked, [8, 11]).map((c) => c.row)).toEqual([2, 3, 4, 6, 7, 8]);
  });

  it("flags a row matching an existing session as a duplicate", () => {
    const checked = checkRows(parsed.rows, {
      ...ctx,
      existing: [{ clientId: "c2", date: "2026-10-05", startMinute: 930, cptCode: "97153" }],
    });
    expect(checked[0]!.status).toBe("duplicate");
    expect(checked[0]!.messages[0]).toMatch(/^Already recorded/);
  });

  it("refuses future dates, a role the code does not allow, and an inactive client", () => {
    const checked = checkRows(parsed.rows, {
      ...ctx,
      asOf: "2026-10-06",
      staffMatches: { ...ctx.staffMatches, [nameKey("Avery Sample")]: { role: "RBT", code: null } },
      clients: new Map([...ctx.clients, ["c3", { ...ctx.clients.get("c3")!, status: "inactive" }]]),
    });
    const by = Object.fromEntries(checked.map((c) => [c.row, c]));
    expect(by[4]!.messages).toContain("The date 2026-10-07 is in the future");
    expect(by[4]!.messages).toContain("97155 must be delivered by a BCBA or BCaBA, not by an RBT");
    expect(by[7]!.messages[0]).toMatch(/inactive/);
  });

  it("units come from the duration when the file has none (15-minute rule)", () => {
    const g = readSessionTable("generic_sessions.xlsx", fixture("generic_sessions.xlsx"));
    const p = parseRows(g, suggestMapping(profileByKey("generic")!, g.headers));
    const checked = checkRows(p.rows, {
      ...ctx,
      clientMatches: {
        [`name:${nameKey("Charlie Testchild")}`]: "c3",
        [`name:${nameKey("Bravo Testchild")}`]: "c2",
      },
      staffMatches: {
        // A technician's 97153 needs a staff code; the BCBA's other codes do not.
        [nameKey("Morgan Fictional")]: { role: "RBT", code: "RBT-M" },
        [nameKey("Avery Sample")]: { role: "BCBA", code: null },
      },
    });
    expect(checked.map((c) => [c.status, c.units, c.unitsFrom, c.inPerson])).toEqual([
      ["ready", 8, "duration", true],
      ["ready", 6, "duration", true],
      ["ready", 4, "duration", false],
      ["ready", 4, "duration", true],
    ]);
  });

  it("from one client's Records page, other clients' rows are skipped", () => {
    const checked = checkRows(parsed.rows, { ...ctx, scopeClientId: "c2" });
    expect(checked.find((c) => c.row === 7)!.status).toBe("skipped");
    expect(checked.find((c) => c.row === 2)!.status).toBe("ready");
  });

  it("moves a sample's dates when asked", () => {
    const shifted = parseRows(t, mapping, { dateShiftDays: 10 });
    expect(shifted.rows[0]!.date).toBe("2026-10-15");
  });
});
