import { describe, expect, it } from "vitest";
import { displayOffsetDays, formatInstant, instantDay, practiceToday } from "@/lib/clock";
import { toDay } from "@/lib/dates";
import { neutralUploadName } from "@/lib/upload-names";

// 9:30 PM Eastern on Monday Nov 2, 2026 (6:30 PM Pacific): already Nov 3 in UTC.
const EVENING = new Date("2026-11-03T02:30:00Z");
const NY = "America/New_York";
const LA = "America/Los_Angeles";

describe("one today, in the practice's time zone", () => {
  it("a US evening is still today, not the UTC tomorrow", () => {
    expect(toDay(EVENING)).toBe("2026-11-03"); // the old source of the mismatch
    expect(practiceToday(NY, { asOf: null, now: EVENING })).toBe("2026-11-02");
    expect(practiceToday(LA, { asOf: null, now: EVENING })).toBe("2026-11-02");
    // Eastern when the practice never chose a zone.
    expect(practiceToday(null, { asOf: null, now: EVENING })).toBe("2026-11-02");
  });

  it("an instant made this evening shows on the same day as today", () => {
    for (const tz of [NY, LA]) {
      const o = { asOf: null, now: EVENING };
      expect(instantDay(EVENING, tz, o)).toBe(practiceToday(tz, o));
    }
    expect(formatInstant(EVENING, NY, { asOf: null, now: EVENING })).toBe("Nov 2, 2026, 9:30 PM ET");
    expect(formatInstant(EVENING, LA, { asOf: null, now: EVENING })).toBe("Nov 2, 2026, 6:30 PM PT");
  });

  it("on a pinned demo clock, what is done now shows on the pinned day", () => {
    const o = { asOf: "2026-10-29", now: EVENING };
    expect(practiceToday(NY, o)).toBe("2026-10-29");
    expect(displayOffsetDays(EVENING, NY, o)).toBe(-4);
    expect(instantDay(EVENING, NY, o)).toBe("2026-10-29");
    expect(instantDay(EVENING, LA, o)).toBe("2026-10-29");
    expect(formatInstant(EVENING, NY, o)).toBe("Oct 29, 2026, 9:30 PM ET");
    // Nothing shows after today; dated scenario records up to today show as they are.
    expect(instantDay(new Date("2026-11-01T15:00:00Z"), NY, o)).toBe("2026-10-29");
    expect(instantDay(new Date("2026-09-20T15:00:00Z"), NY, o)).toBe("2026-09-20");
    expect(instantDay(new Date("2026-10-30T02:00:00Z"), NY, o)).toBe("2026-10-29"); // 10 PM ET Oct 29
  });

  it("an unpinned clock never moves a timestamp", () => {
    expect(displayOffsetDays(EVENING, NY, { asOf: null, now: EVENING })).toBe(0);
  });

  it("upload names carry the day they are given", () => {
    expect(neutralUploadName("Payor letter", "x.pdf", "2026-11-02")).toBe(
      "Payor letter (.pdf), uploaded 2026-11-02",
    );
  });
});
