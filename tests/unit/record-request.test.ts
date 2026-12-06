import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/dates";
import { csvCell, toCsv } from "@/lib/records/csv";
import {
  RECORD_REQUEST_DAYS,
  recordRequestBadge,
  recordRequestDue,
  recordRequestState,
} from "@/lib/records/request";
import { AS_OF } from "../helpers/synthetic-eval";

describe("right-of-access due date", () => {
  it('says "due today" (urgent) on the last day of the window, never "due in 0 days"', () => {
    const at = (daysAgo: number) =>
      recordRequestBadge(
        recordRequestState({ requestedOn: addDays(AS_OF, -daysAgo), deliveredOn: null }, AS_OF),
      );
    expect(at(30)).toEqual({ level: "danger", text: "due today" });
    expect(at(29)).toEqual({ level: "warn", text: "due in 1 day" });
    expect(at(10)).toEqual({ level: "warn", text: "due in 20 days" });
    expect(at(31)).toEqual({ level: "danger", text: "overdue by 1 day" });
    expect(at(33)).toEqual({ level: "danger", text: "overdue by 3 days" });
    expect(
      recordRequestBadge(
        recordRequestState({ requestedOn: addDays(AS_OF, -40), deliveredOn: addDays(AS_OF, -2) }, AS_OF),
        "Mail",
      ),
    ).toEqual({ level: "ok", text: `delivered ${addDays(AS_OF, -2)} · Mail` });
  });

  it("is 30 days after the request, across month and year ends", () => {
    expect(RECORD_REQUEST_DAYS).toBe(30);
    expect(recordRequestDue("2026-01-15")).toBe("2026-02-14");
    expect(recordRequestDue("2026-12-15")).toBe("2027-01-14");
    expect(recordRequestDue("2028-02-10")).toBe("2028-03-11");
    expect(recordRequestDue(AS_OF)).toBe(addDays(AS_OF, 30));
  });

  it("counts down to the due day, then counts overdue days, until delivered", () => {
    const requestedOn = addDays(AS_OF, -10);
    expect(recordRequestState({ requestedOn, deliveredOn: null }, AS_OF)).toEqual({
      status: "open",
      dueOn: addDays(AS_OF, 20),
      daysLeft: 20,
    });
    expect(recordRequestState({ requestedOn: addDays(AS_OF, -30), deliveredOn: null }, AS_OF)).toMatchObject({
      status: "open",
      daysLeft: 0,
    });
    expect(recordRequestState({ requestedOn: addDays(AS_OF, -33), deliveredOn: null }, AS_OF)).toEqual({
      status: "overdue",
      dueOn: addDays(AS_OF, -3),
      daysOverdue: 3,
    });
    expect(recordRequestState({ requestedOn, deliveredOn: AS_OF }, AS_OF)).toEqual({
      status: "delivered",
      deliveredOn: AS_OF,
    });
  });
});

describe("record export CSV", () => {
  it("quotes what needs quoting and writes numbers as numbers", () => {
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell(12.5)).toBe("12.5");
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell(null)).toBe("");
    expect(csvCell(true)).toBe("yes");
  });

  it("never lets a text cell run as a spreadsheet formula", () => {
    for (const s of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\tx"])
      expect(csvCell(s).replace(/^"/, "")).toMatch(/^'/);
  });

  it("writes a header and rows with CRLF and refuses ragged rows", () => {
    expect(toCsv(["a", "b"], [[1, "x"]])).toBe("a,b\r\n1,x\r\n");
    expect(() => toCsv(["a", "b"], [[1]])).toThrow(/expected 2/);
  });
});
