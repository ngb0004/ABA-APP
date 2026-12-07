/**
 * Building the treatment plan: starting an initial plan for Alpha, the section list, the "i" button
 * (what goes in a section), drafting a section with AI, how numbers stay sourced (the AI never writes
 * a figure), editing, resolving the required items, approving one section, what happens when a
 * number changes after approval (frozen values and re-approval), starting a section you write
 * yourself from its template, and the pre-submission audit. Signed in as the synthetic BCBA.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, readingMs, type Tour } from "../tour";

/** Scrolls an element into view, clear of the caption bar at the bottom. */
async function center(target: Locator, block: "center" | "start" = "center") {
  await target.evaluate((el, b) => el.scrollIntoView({ block: b, behavior: "smooth" }), block);
  await target.page().waitForTimeout(900);
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * Keeps an outline on `target` for `ms` without the pointer on top of it, so the thing being
 * explained stays readable (point the pointer at something beside it first).
 */
async function outline(t: Tour, target: Locator | Box, ms: number) {
  const box = "evaluate" in target ? await target.boundingBox() : target;
  if (!box) throw new Error("outline(): element is not visible");
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await t.page.evaluate(
      (b) => (window as Window & { __tourHighlight?: (b: Box) => void }).__tourHighlight?.(b),
      box,
    );
    await t.pause(Math.min(1100, Math.max(0, until - Date.now())));
  }
  // Move the outline off screen so it never lingers over the next step (or the end card).
  await t.page.evaluate(() =>
    (window as Window & { __tourHighlight?: (b: Box) => void }).__tourHighlight?.({
      x: -100,
      y: -100,
      width: 0,
      height: 0,
    }),
  );
}

/** The day the tour server treats as today (the template's seed date). */
function asOfDay(): string {
  return readFileSync(path.join(__dirname, "../../.next-tour/tour-as-of"), "utf8").trim();
}

export default defineTour({
  key: "treatment-plan",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    await t.begin();

    // Start a plan
    await t.caption("A plan belongs to one client, so start on the client's page. Click their name.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("link", { name: "Alpha Testchild" }));
    const plans = page.getByTestId("plans-link");
    await plans.waitFor();
    await t.point(plans);
    await t.caption("Then open the Treatment plan tab.", { wait: false });
    await t.pause(1200);
    await t.click(plans);
    await page.getByRole("heading", { name: "Treatment plan", level: 1 }).waitFor();
    await t.point(page.getByTestId("new-initial-plan"));
    await t.caption(
      "Alpha is new to services, so click Start initial plan. For a returning child, you'd start a reauthorization plan.",
      { wait: false },
    );
    await t.pause(4500);
    await t.click(page.getByTestId("new-initial-plan"));
    await page.waitForURL(/\/plans\//);
    await page.getByRole("heading", { name: "Initial treatment plan" }).waitFor();
    const planUrl = new URL(page.url()).pathname;

    const nav = page.getByTestId("plan-nav");
    await t.point(nav.locator(".plan-nav-list"));
    await t.caption(
      "The plan is split into sections. The list on the right shows where each one stands, and what's still open.",
    );
    await t.point(page.getByTestId("plan-nav-next"));
    await t.caption("This green link always takes you to the next section that still needs you.");
    await t.point(page.locator(".plan-main details summary").filter({ hasText: "Assessments used" }));
    await t.caption(
      "Assessments used in this plan shows which results the plan reports. Open it to change them.",
    );

    // What goes in this section: the "i" button
    const key = "goal_summary";
    const section = page.getByTestId(`section-${key}`);
    await t.caption("Let's work through one section, the goal summary. Click its name in the list.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(nav.getByTestId(`nav-item-${key}`));
    await center(section, "start");
    const info = section.getByTestId(`info-${key}`);
    await t.point(info);
    await t.caption("Not sure what a section should say? Click the small i beside its title.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(info);
    const panel = section.getByTestId(`info-panel-${key}`);
    await panel.waitFor();
    await t.point(panel.getByTestId(`info-items-${key}`));
    await t.caption(
      "The panel says what the section is for, and what information the payor expects to find.",
    );
    await t.point(panel.locator("dl.info-template"));
    await t.caption("It also gives a short outline you can follow. Click Close when you're done.", {
      wait: false,
    });
    await t.pause(3000);
    const close = panel.getByRole("button", { name: "Close" });
    await t.click(close);
    await panel.waitFor({ state: "detached" });

    // Draft one section
    await center(section, "start");
    await t.point(section.getByTestId(`draft-${key}`));
    await t.caption(
      "Now click Draft with AI. The AI never sees the child's name, birth date, or ID numbers.",
      {
        wait: false,
      },
    );
    await t.pause(3500);
    await t.click(section.getByTestId(`draft-${key}`));
    const body = section.locator(".section-body");
    await body.waitFor();
    const number = body.locator("a.sourced").filter({ hasText: /\d/ }).first();
    // Point at the sentence (the pointer would hide a short number); the number is clicked later.
    const sentence = body.locator("p").first();
    await t.point(sentence);
    await t.caption(
      "Here's the draft. Yoma put in the child's name and each number from your data. The AI can't write them itself.",
    );

    // Edit
    await t.caption("To change the wording, click Edit.", { wait: false });
    await t.pause(1200);
    await t.click(section.getByRole("button", { name: "Edit", exact: true }));
    const editor = section.getByTestId(`editor-${key}`);
    await editor.waitFor();
    await t.point(editor);
    await t.caption(
      "In the editor, the name and numbers show as placeholders in curly brackets. Leave those, and type your own words.",
      {
        wait: false,
      },
    );
    await t.pause(1500);
    await editor.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    await editor.pressSequentially(" Progress has been steady across home sessions.", { delay: 55 });
    await t.pause(600);
    await t.caption("Then click Save edits.", { wait: false });
    await t.pause(1000);
    await t.click(section.getByTestId(`save-${key}`));
    const state = section.getByTestId(`state-${key}`);
    await state.filter({ hasText: "edited" }).waitFor();
    await center(section, "start");
    const heading = section.getByRole("heading", { level: 2 }).first();
    await t.point(heading, { holdMs: 200 });
    await t.caption("The label now says edited. Every section moves from draft, to edited, to approved.", {
      wait: false,
    });
    await outline(
      t,
      state,
      readingMs("The label now says edited. Every section moves from draft, to edited, to approved."),
    );

    // Required items
    const rows = section.locator("tr").filter({ has: page.locator("input[type=radio]") });
    const n = await rows.count();
    const first = rows.first();
    await center(first);
    await t.point(first);
    await t.caption(
      "Below is what the payor expects in this section. Mark each item Addressed, or None if it doesn't apply.",
      { wait: false },
    );
    await t.pause(2500);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      if (await row.locator("input[type=radio]:checked").count()) continue;
      await t.click(row.getByLabel("Addressed"), { holdMs: 200 });
      await row.locator("input[type=radio]:checked").waitFor({ state: "attached" });
    }
    await t.pause(1500);

    // Approve
    const approve = section.getByTestId(`approve-${key}`);
    await center(approve);
    await t.point(approve);
    await t.caption(
      "Now click Approve this section. You approve every section yourself. The AI only drafts.",
      {
        wait: false,
      },
    );
    await t.pause(3500);
    await t.click(approve);
    await state.filter({ hasText: "approved" }).waitFor();
    await center(section, "start");
    await t.point(heading, { holdMs: 200 });
    await t.caption("It's approved. Yoma also keeps the exact numbers you approved with it.", {
      wait: false,
    });
    await outline(
      t,
      state,
      readingMs("It's approved. Yoma also keeps the exact numbers you approved with it."),
    );

    // Drift: a number changes after approval
    await t.point(number);
    await t.caption(
      "Say a new session is recorded later. Click a number to open its source, the goal's data.",
      {
        wait: false,
      },
    );
    await t.pause(3000);
    await t.click(number);
    await page.getByRole("heading", { name: "Goals", level: 1 }).waitFor();
    const goal = page.getByTestId("goal-data-1");
    await t.caption("This is the goal's page, with its graph. Open Data to see every data point.", {
      wait: false,
    });
    await center(goal);
    await t.click(goal.locator("summary"));
    const form = page.getByTestId("data-form-1");
    await center(form);
    await t.caption("Add today's result: type the date and the percent correct, then click Add data point.", {
      wait: false,
    });
    await t.point(form.getByLabel("Date"), { holdMs: 300 });
    await form.getByLabel("Date").fill(asOfDay());
    await t.typeSlow(form.getByLabel("Percent correct"), "90", { delayMs: 150 });
    await t.click(form.getByTestId("data-form-1-submit"));
    await goal.getByText(asOfDay()).first().waitFor();
    await t.caption("It's saved. Now go back to the plan.", { wait: false });
    await t.pause(2000);
    await t.goto(planUrl);
    const drift = section.getByTestId(`drift-${key}`);
    await drift.waitFor();
    await center(section, "start");
    await t.point(drift.locator("li").first());
    await t.caption(
      "The approved text keeps the number you approved. Yoma flags the change, and shows the old and new values.",
    );
    await t.point(section.getByTestId(`reapprove-${key}`));
    await t.caption(
      "The plan can't be exported until you look again. When you agree, click Re-approve with new values.",
      { wait: false },
    );
    await t.pause(4000);
    await t.click(section.getByTestId(`reapprove-${key}`));
    await drift.waitFor({ state: "detached" });
    await t.pause(800);

    // A section you write yourself, started from its template
    const own = "signatures_attestation";
    const ownSection = page.getByTestId(`section-${own}`);
    await center(ownSection, "start");
    const ownInfo = ownSection.getByTestId(`info-${own}`);
    await t.point(ownInfo);
    await t.caption(
      "A few sections are yours to write, like this one. The AI never drafts them. Click the i.",
      {
        wait: false,
      },
    );
    await t.pause(3000);
    await t.click(ownInfo);
    const ownPanel = ownSection.getByTestId(`info-panel-${own}`);
    await ownPanel.waitFor();
    const startTemplate = ownPanel.getByTestId(`info-template-${own}`);
    await center(startTemplate);
    await t.point(startTemplate);
    await t.caption("To save typing, click Start from template.", { wait: false });
    await t.pause(1800);
    await t.click(startTemplate);
    const ownEditor = ownSection.getByTestId(`editor-${own}`);
    await ownEditor.waitFor();
    await center(ownEditor);
    await t.point(ownEditor);
    await t.caption(
      "Replace each prompt in square brackets with your own words. A prompt left in brackets blocks export.",
    );
    const closeEditor = ownSection.getByRole("button", { name: "Close editor" });
    await t.point(closeEditor);
    await t.caption("We'll finish this one later. Click Close editor.", { wait: false });
    await t.pause(1500);
    await t.click(closeEditor);
    await ownEditor.waitFor({ state: "detached" });

    // Pre-submission audit
    const audit = page.getByTestId("audit-panel");
    const auditHeading = audit.getByRole("heading", { name: "Pre-submission audit" });
    await center(auditHeading);
    await t.point(auditHeading);
    await t.caption(
      "At the bottom, the pre-submission audit checks the whole plan against the payor's rules.",
    );
    const failRow = audit.locator("tr").first();
    await t.point(failRow.locator("td").nth(1), { holdMs: 200 });
    await t.caption("Red lines block export, like sections or goals that aren't approved yet.", {
      wait: false,
    });
    await outline(
      t,
      failRow,
      readingMs("Red lines block export, like sections or goals that aren't approved yet."),
    );
    const warnRow = audit
      .locator("tr")
      .filter({ has: page.locator(".badge.warn") })
      .first();
    await center(warnRow);
    await t.point(warnRow.locator("td").nth(1), { holdMs: 200 });
    await t.caption(
      "Yellow warnings are things to check by hand. They don't stop export, but read each one.",
      {
        wait: false,
      },
    );
    await outline(
      t,
      warnRow,
      readingMs("Yellow warnings are things to check by hand. They don't stop export, but read each one."),
    );

    await t.finish(
      "You can start a plan, use the i button and templates, draft and approve each section, and re-approve changed numbers.",
    );
  },
});
