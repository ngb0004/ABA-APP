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
        onStart: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain("Start from template");
    expect(html).toContain("You write this section.");
  });
});
