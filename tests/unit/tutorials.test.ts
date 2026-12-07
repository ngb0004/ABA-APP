import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tutorialForPath, TUTORIAL_GROUPS, TUTORIALS } from "../../tutorials/manifest";
import { CAPTION_MAX_CHARS, readingMs, toVtt } from "../../tutorials/tour";
import { TOURS } from "../../tutorials/tours";

describe("how-to video manifest", () => {
  it("has unique keys, each with a tour module of the same key", () => {
    const keys = TUTORIALS.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(TOURS.map((t) => t.key).sort()).toEqual([...keys].sort());
    for (const tour of TOURS) {
      const section = TUTORIALS.find((t) => t.key === tour.key)!;
      expect(tour.title).toBe(section.title);
      expect(tour.start.startsWith("/")).toBe(true);
    }
  });

  it("uses URL-safe keys, known groups and app-style routes", () => {
    for (const t of TUTORIALS) {
      expect(t.key).toMatch(/^[a-z][a-z-]*$/);
      expect(TUTORIAL_GROUPS).toContain(t.group);
      expect(t.summary.length).toBeGreaterThan(10);
      for (const r of t.routes) expect(r).toMatch(/^\/[a-z0-9/[\]-]*$/);
    }
  });

  it("maps app paths to their section", () => {
    const id = "6f1c1d3e-0000-4000-8000-000000000001";
    expect(tutorialForPath("/")?.key).toBe("getting-started");
    expect(tutorialForPath("/clients")?.key).toBe("clients");
    expect(tutorialForPath("/clients/new")?.key).toBe("clients");
    expect(tutorialForPath(`/clients/${id}`)?.key).toBe("clients");
    expect(tutorialForPath(`/clients/${id}/intake`)?.key).toBe("intake");
    expect(tutorialForPath(`/clients/${id}/vbmapp`)?.key).toBe("assessments");
    expect(tutorialForPath(`/plans/${id}`)?.key).toBe("treatment-plan");
    expect(tutorialForPath(`/plans/${id}/packet`)?.key).toBe("reauth-packet");
    expect(tutorialForPath(`/clients/${id}/requirements`)?.key).toBe("payors");
    expect(tutorialForPath("/settings")?.key).toBe("team");
    expect(tutorialForPath("/audit?all=1")?.key).toBe("audit");
    expect(tutorialForPath("/help")).toBeUndefined();
    expect(tutorialForPath("/login")).toBeUndefined();
  });
});

describe("tour captions", () => {
  it("stay up at least 2.5 s, about 60 ms per character", () => {
    expect(readingMs("Short.")).toBe(2500);
    expect(readingMs("x".repeat(100))).toBe(6000);
    expect(CAPTION_MAX_CHARS).toBeLessThanOrEqual(160);
  });

  it("write WebVTT shifted to the trimmed video", () => {
    const vtt = toVtt(
      [
        { startMs: 1500, endMs: 4000, text: "First" },
        { startMs: 4000, endMs: 3_725_250, text: "Second" },
      ],
      1000,
    );
    expect(vtt).toBe(
      "WEBVTT\n\n1\n00:00:00.500 --> 00:00:03.000\nFirst\n\n2\n00:00:03.000 --> 01:02:04.250\nSecond\n",
    );
  });
});

describe("shipped video captions", () => {
  // Plans moved from the bottom of the client page to their own tab, and the start buttons were renamed:
  // captions that still describe the old page would send users looking for things that are gone.
  const STALE = [
    /near the bottom of the client/i,
    /New initial plan/,
    /New reauth plan/,
    /buttons (along the top )?open/i,
  ];
  const dir = join(__dirname, "../../public/help/videos");
  const files = readdirSync(dir).filter((f) => f.endsWith(".vtt"));

  it("exist for every tutorial", () => {
    expect(files.sort()).toEqual(TUTORIALS.map((t) => `${t.key}.vtt`).sort());
  });

  it.each(files)("%s does not describe the old client page", (f) => {
    const text = readFileSync(join(dir, f), "utf8");
    for (const re of STALE) expect(text, `${f} matches ${re}`).not.toMatch(re);
  });

  it.each(TOURS.map((t) => t.key))("the %s tour does not describe the old client page", (key) => {
    const text = readFileSync(join(__dirname, `../../tutorials/tours/${key}.ts`), "utf8");
    for (const re of STALE) expect(text, `${key} matches ${re}`).not.toMatch(re);
  });
});
