import { describe, expect, it } from "vitest";
import {
  ALL_GOALS_MESSAGE,
  ASSESSMENT_MESSAGE,
  CELEBRATIONS_DEFAULT,
  EXPORT_MESSAGE,
  FIRST_SECTION_MESSAGE,
  HALFWAY_MESSAGE,
  LAST_SECTION_MESSAGE,
  SECTION_MESSAGES,
  celebrationsEnabled,
  pickCelebration,
  pickRotating,
  sectionMilestone,
} from "@/lib/celebrate";

const section = (done: number, total: number) => ({ kind: "section" as const, done, total, planId: "p1" });

describe("celebration preference", () => {
  it("is on unless the person turned it off", () => {
    expect(CELEBRATIONS_DEFAULT).toBe(true);
    expect(celebrationsEnabled(undefined)).toBe(true);
    expect(celebrationsEnabled(null)).toBe(true);
    expect(celebrationsEnabled(true)).toBe(true);
    expect(celebrationsEnabled(false)).toBe(false);
  });
});

describe("section milestones", () => {
  it("marks the first, the halfway crossing, and the last", () => {
    expect(sectionMilestone(1, 23)).toBe("first");
    expect(sectionMilestone(11, 23)).toBeNull();
    expect(sectionMilestone(12, 23)).toBe("halfway");
    expect(sectionMilestone(13, 23)).toBeNull();
    expect(sectionMilestone(23, 23)).toBe("last");
    expect(sectionMilestone(10, 20)).toBe("halfway");
    expect(sectionMilestone(11, 20)).toBeNull();
  });

  it("prefers last over first, and first over halfway", () => {
    expect(sectionMilestone(1, 1)).toBe("last");
    expect(sectionMilestone(1, 2)).toBe("first");
    expect(sectionMilestone(2, 2)).toBe("last");
  });

  it("has none for an empty plan", () => {
    expect(sectionMilestone(0, 0)).toBeNull();
    expect(sectionMilestone(0, 5)).toBeNull();
  });
});

describe("pickCelebration", () => {
  it("shows progress for a section", () => {
    const c = pickCelebration(section(13, 23), null, () => 0);
    expect(c.progress).toBe("13 of 23 sections approved");
    expect(SECTION_MESSAGES).toContain(c.message);
    expect(c.milestone).toBeNull();
    expect(c.big).toBe(false);
    expect(c.link).toBeNull();
  });

  it("has special words for the first and halfway sections", () => {
    expect(pickCelebration(section(1, 23)).message).toBe(FIRST_SECTION_MESSAGE);
    expect(pickCelebration(section(12, 23)).message).toBe(HALFWAY_MESSAGE);
  });

  it("sends the last section to the packet, with a bigger celebration", () => {
    const c = pickCelebration(section(23, 23));
    expect(c.message).toBe(LAST_SECTION_MESSAGE);
    expect(c.message).toBe("Every section is approved! The plan is ready for the pre-submission audit.");
    expect(c.progress).toBe("23 of 23 sections approved");
    expect(c.milestone).toBe("last");
    expect(c.big).toBe(true);
    expect(c.link?.href).toBe("/plans/p1/packet");
  });

  it("never repeats the message shown just before", () => {
    let previous: string | null = null;
    // Every random value, including ones that would land on the previous message.
    for (let i = 0; i < 200; i++) {
      const r = (i % 20) / 20;
      const c = pickCelebration(section(5, 23), previous, () => r);
      expect(c.message).not.toBe(previous);
      previous = c.message;
    }
    for (const m of SECTION_MESSAGES)
      for (const r of [0, 0.5, 0.9999]) expect(pickRotating(m, () => r)).not.toBe(m);
  });

  it("rotates through a varied list", () => {
    expect(SECTION_MESSAGES.length).toBeGreaterThanOrEqual(20);
    expect(new Set(SECTION_MESSAGES).size).toBe(SECTION_MESSAGES.length);
    const seen = new Set(Array.from({ length: 20 }, (_, i) => pickRotating(null, () => i / 20)));
    expect(seen.size).toBe(20);
  });

  it("keeps the words free of figures (progress carries the counts)", () => {
    for (const m of [...SECTION_MESSAGES, FIRST_SECTION_MESSAGE, HALFWAY_MESSAGE, LAST_SECTION_MESSAGE])
      expect(m).not.toMatch(/\d/);
  });

  it("clamps odd counts", () => {
    expect(pickCelebration(section(30, 23)).progress).toBe("23 of 23 sections approved");
    expect(pickCelebration(section(1, 1)).progress).toBe("1 of 1 section approved");
  });

  it("covers the other completions", () => {
    expect(pickCelebration({ kind: "assessment" }).message).toBe(ASSESSMENT_MESSAGE);
    expect(pickCelebration({ kind: "export" }).message).toBe(EXPORT_MESSAGE);
    const g = pickCelebration({ kind: "goals", done: 6, total: 6 });
    expect(g.message).toBe(ALL_GOALS_MESSAGE);
    expect(g.progress).toBe("6 of 6 goals approved");
    expect(g.big).toBe(true);
  });
});
