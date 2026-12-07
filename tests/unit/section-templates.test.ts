import * as React from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SectionInfo } from "@/components/section-editor";
import { unresolvedPlaceholders } from "@/lib/goals/checks";
import { INTAKE_FIELDS } from "@/lib/intake/schema";
import { LEGACY_SECTIONS, SECTIONS } from "@/lib/plan/sections";
import { SECTION_TEMPLATES, templateText } from "@/lib/plan/templates";
import { requiredItemsFor } from "@/lib/services/plans";

// The component is compiled with the classic JSX runtime under Vitest.
(globalThis as { React?: typeof React }).React = React;

const ALL = [...SECTIONS, ...LEGACY_SECTIONS];

const decode = (s: string) =>
  s
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

describe("section templates", () => {
  it("every section, current and legacy, has a template with a purpose and an outline", () => {
    for (const s of ALL) {
      const t = SECTION_TEMPLATES[s.key];
      expect(t, s.key).toBeDefined();
      expect(t.purpose.trim().length, s.key).toBeGreaterThan(20);
      expect(t.outline.length, s.key).toBeGreaterThan(0);
      expect(templateText(s.key), s.key).toBeTruthy();
    }
    expect(Object.keys(SECTION_TEMPLATES).sort()).toEqual(ALL.map((s) => s.key).sort());
  });

  it("templates contain no digits, so text started from one never trips the numeric firewall", () => {
    for (const s of ALL) {
      const t = SECTION_TEMPLATES[s.key];
      expect(templateText(s.key), s.key).not.toMatch(/\d/);
      expect(t.purpose, s.key).not.toMatch(/\d/);
    }
  });

  it("every prompt is an unfilled placeholder, so a section cannot be approved straight from the template", () => {
    for (const s of ALL) {
      const t = SECTION_TEMPLATES[s.key];
      const text = templateText(s.key)!;
      const found = unresolvedPlaceholders(text);
      expect(found, s.key).toHaveLength(t.outline.length);
      for (const o of t.outline) {
        expect(o.prompt, s.key).not.toMatch(/[[\]\n]/);
        expect(o.heading, s.key).not.toMatch(/[[\]\n]/);
      }
    }
  });

  it("every prompt fits the placeholder check's length, so each one blocks approval until filled", () => {
    for (const s of ALL)
      for (const o of SECTION_TEMPLATES[s.key].outline)
        expect(o.prompt.length, `${s.key}: ${o.prompt}`).toBeLessThanOrEqual(120);
  });

  it("prompts never ask the BCBA to type figures the record already holds", () => {
    // Typed figures are unsourced: they are flagged in the audit and can drift from the record.
    const asksForFigure = [
      /\bdates?\b(?![^;]*\brecord\b)/i,
      /how many/i,
      /hours and units for/i,
      /main scores/i,
      /time block/i,
      /\bcodes?\b(?![^;]*\b(record|authorization)\b)/i,
    ];
    for (const s of ALL)
      for (const o of SECTION_TEMPLATES[s.key].outline) {
        if (/date the signature when you sign/i.test(o.prompt)) continue;
        if (/each recommended code and its purpose/i.test(o.prompt)) continue;
        for (const re of asksForFigure) expect(o.prompt, `${s.key}: ${o.heading}`).not.toMatch(re);
      }
  });

  it("the sensitive-history prompt says what to do when there is no statement", () => {
    for (const key of ["biopsychosocial", "background"] as const) {
      const o = SECTION_TEMPLATES[key].outline.find((x) => x.heading === "Additional history")!;
      expect(o.prompt).toMatch(/delete this heading if there is none/);
    }
  });

  it("templates never use the auto-filled client or caregiver placeholders, or value tokens", () => {
    for (const s of ALL) {
      const text = templateText(s.key)!;
      expect(text, s.key).not.toContain("[Client]");
      expect(text, s.key).not.toContain("[Caregiver]");
      expect(text, s.key).not.toContain("{{");
    }
  });

  it("restricted intake topics are not prompted for in section text", () => {
    const restricted = INTAKE_FIELDS.filter((f) => f.sensitivity === "restricted").map((f) => f.label);
    expect(restricted.length).toBeGreaterThan(0);
    for (const s of ALL) {
      const text = templateText(s.key)!.toLowerCase();
      for (const label of restricted) expect(text, `${s.key}: ${label}`).not.toContain(label.toLowerCase());
      for (const word of ["abuse", "substance", "suicid", "psychiatric"])
        expect(text, `${s.key}: ${word}`).not.toContain(word);
    }
  });
});

describe("section info panel", () => {
  it("lists exactly the section's required items for the plan, including intake and payor items", () => {
    const rule = {
      type: "plan_content",
      params: { must_include: ["background", "medications"] },
      source: { name: "Synthetic Payor Manual" },
    };
    const items = requiredItemsFor("biopsychosocial", "reauth", {}, [rule], {});
    expect(items.some((i) => i.key.startsWith("intake:"))).toBe(true);
    expect(items.some((i) => i.key.startsWith("payor:"))).toBe(true);

    const html = renderToStaticMarkup(
      createElement(SectionInfo, {
        id: "info",
        sectionKey: "biopsychosocial",
        template: SECTION_TEMPLATES.biopsychosocial,
        items,
        bcbaOnly: false,
        onClose: () => {},
      }),
    );
    const list = html.match(/<ul class="info-checklist"[^>]*>(.*?)<\/ul>/)![1];
    const shown = [...list.matchAll(/<li>(.*?)<\/li>/g)].map((m) => decode(m[1]));
    expect(shown).toEqual(items.map((i) => i.label));
    // The outline is shown, and without an edit role there is no Start from template button.
    for (const o of SECTION_TEMPLATES.biopsychosocial.outline) expect(decode(html)).toContain(o.prompt);
    expect(html).not.toContain("Start from template");
  });

  it("offers Start from template only when given an edit action, and marks BCBA-only sections", () => {
    const items = requiredItemsFor("signatures_attestation", "initial", {}, [], {});
    const html = renderToStaticMarkup(
      createElement(SectionInfo, {
        id: "info",
        sectionKey: "signatures_attestation",
        template: SECTION_TEMPLATES.signatures_attestation,
        items,
        bcbaOnly: true,
        onStart: () => true,
        onClose: () => {},
      }),
    );
    expect(html).toContain("Start from template");
    // Said once, in bold, not repeated by the purpose sentence.
    expect(decode(html).match(/You write this section/g)).toHaveLength(1);
    expect(SECTION_TEMPLATES.telehealth_readiness.purpose).not.toMatch(/You write this section/);
    // Editors get the bracket note; it shows the brackets it talks about.
    expect(decode(html)).toContain("replace each [bracketed] prompt");
  });

  it("read-only viewers do not get the note about replacing prompts", () => {
    const html = renderToStaticMarkup(
      createElement(SectionInfo, {
        id: "info",
        sectionKey: "coordination_of_care",
        template: SECTION_TEMPLATES.coordination_of_care,
        items: [],
        bcbaOnly: false,
        onClose: () => {},
      }),
    );
    expect(html).not.toContain("bracketed");
    expect(html).not.toContain("info-note-");
  });

  it("each panel is named after its own section", () => {
    const html = renderToStaticMarkup(
      createElement(SectionInfo, {
        id: "info",
        titleId: "title-x",
        sectionKey: "coordination_of_care",
        template: SECTION_TEMPLATES.coordination_of_care,
        items: [],
        bcbaOnly: false,
        onClose: () => {},
      }),
    );
    expect(html).toContain('aria-labelledby="info-label title-x"');
    expect(html).not.toContain('aria-label="What goes in this section"');
  });
});
