import { describe, expect, it } from "vitest";
import {
  durationMinutes,
  parseDay,
  parseDuration,
  parseServiceCode,
  parseTime,
  statusKept,
  unitsFromMinutes,
  inPersonFromLocation,
  UNIT_MINUTES,
} from "@/lib/imports/session-units";
import { duplicateKey, findDuplicates } from "@/lib/imports/session-rows";
import { CPT_CODES } from "@/lib/services/records";

describe("unitsFromMinutes (15-minute units, a unit once more than half is reached)", () => {
  it.each([
    [0, 0],
    [7, 0],
    [8, 1],
    [15, 1],
    [22, 1],
    [23, 2],
    [30, 2],
    [37, 2],
    [38, 3],
    [60, 4],
    [120, 8],
    [480, 32],
    [487, 32],
    [488, 33],
  ])("%i minutes → %i units", (m, u) => expect(unitsFromMinutes(m)).toBe(u));

  it("refuses negative or fractional minutes", () => {
    expect(() => unitsFromMinutes(-1)).toThrow();
    expect(() => unitsFromMinutes(1.5)).toThrow();
  });

  it("every CPT code the app tracks is a 15-minute code", () => {
    for (const c of CPT_CODES) expect(UNIT_MINUTES[c]).toBe(15);
  });
});

describe("times and durations", () => {
  it.each([
    ["9:00 AM", 540],
    ["09:00", 540],
    ["9:00:00", 540],
    ["12:00 PM", 720],
    ["12:30 AM", 30],
    ["1:15 pm", 795],
    ["13:15", 795],
    ["9am", 540],
    ["0.375", 540],
    ["2026-09-14 09:30", 570],
    ["9/14/2026 1:00 PM", 780],
  ])("parseTime(%s) = %i", (t, m) => expect(parseTime(t)).toBe(m));

  it.each(["", "25:00", "9:75", "noon", "13:00 PM"])("parseTime(%s) is null", (t) =>
    expect(parseTime(t)).toBeNull(),
  );

  it("minutes between start and end; an end before the start is refused", () => {
    expect(durationMinutes(540, 660)).toBe(120);
    expect(durationMinutes(540, 540)).toBe(0);
    expect(durationMinutes(660, 540)).toBeNull();
  });

  it.each([
    ["120", "minutes", 120],
    ["2", "hours", 120],
    ["2.5", "hours", 150],
    ["1.25", "hours", 75],
    ["2:30", "auto", 150],
    ["150", "auto", 150],
    ["150 min", "auto", 150],
    ["2.5 hrs", "auto", 150],
    ["2 h", "auto", 120],
    ["0:45", "auto", 45],
  ] as const)("parseDuration(%s, %s) = %i", (v, unit, m) => expect(parseDuration(v, unit)).toBe(m));

  it.each(["", "abc", "-5", "2:75"])("parseDuration(%s) is null", (v) =>
    expect(parseDuration(v, "auto")).toBeNull(),
  );
});

describe("dates", () => {
  it.each([
    ["2026-09-14", "2026-09-14"],
    ["9/14/2026", "2026-09-14"],
    ["09/04/2026", "2026-09-04"],
    ["9/14/26", "2026-09-14"],
    ["9/14/2026 9:00 AM", "2026-09-14"],
    ["2026-09-14T09:00:00", "2026-09-14"],
    ["Sep 14, 2026", "2026-09-14"],
    ["14-Sep-2026", "2026-09-14"],
    // Midnight UTC is how many systems write a plain date.
    ["2026-09-14T00:00:00Z", "2026-09-14"],
    ["2026-09-14T00:00:00.000Z", "2026-09-14"],
  ])("parseDay(%s) = %s", (v, d) => expect(parseDay(v)).toBe(d));

  // An instant in another zone is not a day of service: 9:30 PM Eastern on 9/14 is 01:30 UTC on 9/15.
  it.each([
    "2026-09-15T01:30:00Z",
    "2026-09-15T01:30:00+00:00",
    "2026-09-14 21:30:00-0400",
    "2026-09-15 01:30 UTC",
  ])("parseDay(%s) refuses a time zone", (v) => expect(parseDay(v)).toBeNull());

  it.each(["", "2026-02-30", "13/01/2026", "yesterday", "46000"])("parseDay(%s) is null", (v) =>
    expect(parseDay(v)).toBeNull(),
  );
});

describe("service codes, status and place of service", () => {
  it.each([
    ["97153", { code: "97153", modifiers: [] }],
    ["97153-HM", { code: "97153", modifiers: ["HM"] }],
    ["97155 HO", { code: "97155", modifiers: ["HO"] }],
    ["97155:HN:95", { code: "97155", modifiers: ["HN", "95"] }],
    ["CPT 97156 - Family guidance", { code: "97156", modifiers: [] }],
    ["0362t", { code: "0362T", modifiers: [] }],
  ])("parseServiceCode(%s)", (v, out) => expect(parseServiceCode(v)).toEqual(out));

  it("an unknown code is returned as written, for the row's error", () => {
    expect(parseServiceCode("H2019")).toEqual({ code: null, raw: "H2019", modifiers: [] });
  });

  it.each([
    ["Completed", true],
    ["completed", true],
    ["Converted", true],
    ["Complete", true],
    ["", true],
    ["Cancelled", false],
    ["Canceled - Client", false],
    ["No Show", false],
    ["Scheduled", false],
  ])("statusKept(%s) = %s", (s, kept) => expect(statusKept(s)).toBe(kept));

  it.each([
    ["Home", true],
    ["12", true],
    ["Clinic", true],
    ["02", false],
    ["10", false],
    ["Telehealth", false],
    ["Telehealth - Home", false],
    ["", true],
  ])("inPersonFromLocation(%s) = %s", (l, inPerson) => expect(inPersonFromLocation(l)).toBe(inPerson));
});

describe("duplicate detection", () => {
  const s = (o: Partial<{ clientId: string; date: string; startMinute: number; cptCode: string }>) => ({
    clientId: "c1",
    date: "2026-09-14",
    startMinute: 540,
    cptCode: "97153",
    ...o,
  });

  it("same client, date, start and code is the same session", () => {
    expect(duplicateKey(s({}))).toBe(duplicateKey(s({})));
    expect(duplicateKey(s({}))).not.toBe(duplicateKey(s({ startMinute: 600 })));
    expect(duplicateKey(s({}))).not.toBe(duplicateKey(s({ cptCode: "97155" })));
    expect(duplicateKey(s({}))).not.toBe(duplicateKey(s({ clientId: "c2" })));
    expect(duplicateKey(s({}))).not.toBe(duplicateKey(s({ date: "2026-09-15" })));
  });

  it("flags rows matching an existing session, and a repeat of an earlier row in the file", () => {
    const existing = [s({})];
    const rows = [
      { row: 2, ...s({}) },
      { row: 3, ...s({ startMinute: 600 }) },
      { row: 4, ...s({ startMinute: 600 }) },
      { row: 5, ...s({ clientId: "c2" }) },
    ];
    expect(findDuplicates(rows, existing)).toEqual(
      new Map([
        [2, { existing: true }],
        [4, { existing: false, ofRow: 3 }],
      ]),
    );
  });
});
