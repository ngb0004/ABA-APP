/**
 * Building the treatment plan: starting an initial plan for Alpha, the section list, drafting a
 * section with AI, how numbers stay sourced (the AI never writes a figure), editing, resolving the
 * required items, approving one section, what happens when a number changes after approval
 * (frozen values and re-approval), and the pre-submission audit. Signed in as the synthetic BCBA.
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

/** Shows a caption and keeps an outline on `target` while it is read. */
async function captionOutlined(t: Tour, text: string, target: Locator | Box) {
  await t.caption(text, { wait: false });
  await outline(t, target, readingMs(text.replace(/\s+/g, " ").trim()));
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
    await t.caption("A plan belongs to one client. Open the client.", { wait: false });
    await t.click(page.getByRole("link", { name: "Alpha Testchild" }));
    const plans = page.getByTestId("plans-link");
    await plans.waitFor();
    await t.point(plans);
    await t.caption("Plans have their own tab at the top of the client's page.", { wait: false });
    await t.click(plans);
    await page.getByRole("heading", { name: "Treatment plan", level: 1 }).waitFor();
    await t.caption("Alpha is new to services and has no plan yet, so this is a first plan.");
    await t.caption(
      "Click Start initial plan. For a returning client you'd choose Start reauthorization plan.",
      {
        wait: false,
      },
    );
    await t.click(page.getByTestId("new-initial-plan"));
    await page.waitForURL(/\/plans\//);
    await page.getByRole("heading", { name: "Initial treatment plan" }).waitFor();
    const planUrl = new URL(page.url()).pathname;

    await t.point(page.locator(".plan-progress strong").first());
    await t.caption("The plan is split into sections. This bar counts how many you have approved.");
    await t.point(page.locator(".section-chips"));
    await t.caption("Each number jumps to a section. They turn green as you approve them.");
    await t.point(page.locator(".alert.info").first());
    await t.caption("The AI writes a first draft of each section. You read it, change it, and approve it.");

    // Draft one section
    const key = "goal_summary";
    const section = page.getByTestId(`section-${key}`);
    await t.caption("Let's do one section. Click its number to jump to it.", { wait: false });
    await t.click(page.locator(".section-chips a", { hasText: /^6$/ }));
    await center(section, "start");
    await t.caption("Click Draft with AI. It only sees what it needs: no names, birth dates or ID numbers.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(section.getByTestId(`draft-${key}`));
    const body = section.locator(".section-body");
    await body.waitFor();
    await t.point(body);
    await t.caption("The draft appears here, marked with a gold line on the left.");
    const number = body.locator("a.sourced").filter({ hasText: /\d/ }).first();
    // Point at the sentence (the pointer would hide a short number); the number is clicked later.
    const sentence = body.locator("p").first();
    await t.point(sentence);
    await t.caption(
      "The AI never writes a number itself. It leaves a placeholder, and Yoma fills in the figure from your data.",
    );
    await t.caption(
      "So every number is underlined and linked to where it came from. Tap one to check its source.",
    );

    // The "What goes in this section" button beside the title (pointed at, not opened).
    const info = section.getByTestId(`info-${key}`);
    if (await info.count()) {
      await center(section, "start");
      await t.point(info, { holdMs: 200 });
      await t.caption(
        "Not sure what belongs here? Click the i beside the title to see what this section should cover.",
      );
    }

    // Edit
    await t.caption("To change the wording, click Edit.", { wait: false });
    await t.click(section.getByRole("button", { name: "Edit", exact: true }));
    const editor = section.getByTestId(`editor-${key}`);
    await editor.waitFor();
    await t.point(editor);
    await t.caption(
      "In the editor, numbers show as placeholders in double curly brackets. Leave those as they are.",
    );
    await editor.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    await t.caption("Type your own words anywhere.", { wait: false });
    await editor.pressSequentially(" Progress has been steady across home sessions.", { delay: 55 });
    await t.pause(600);
    await t.caption(
      "A number you type in yourself is flagged in the audit, so let Yoma fill in the figures.",
    );
    await t.caption("Click Save edits.", { wait: false });
    await t.click(section.getByTestId(`save-${key}`));
    const state = section.getByTestId(`state-${key}`);
    await state.filter({ hasText: "edited" }).waitFor();
    await center(section, "start");
    const heading = section.getByRole("heading", { level: 2 }).first();
    await t.point(heading, { holdMs: 200 });
    await captionOutlined(
      t,
      "The section now says edited. Each section goes from draft, to edited, to approved.",
      state,
    );

    // Required items
    const rows = section.locator("tr").filter({ has: page.locator("input[type=radio]") });
    const n = await rows.count();
    const first = rows.first();
    await center(first);
    await t.point(first);
    await t.caption("Below the text is a checklist of what the payor expects in this section.");
    await t.caption("Mark each item Addressed once the text covers it, or None if it doesn't apply.", {
      wait: false,
    });
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      if (await row.locator("input[type=radio]:checked").count()) continue;
      await t.click(row.getByLabel("Addressed"), { holdMs: 200 });
      await row.locator("input[type=radio]:checked").waitFor({ state: "attached" });
    }

    // Approve
    const approve = section.getByTestId(`approve-${key}`);
    await center(approve);
    await t.caption("Now click Approve this section. You approve every section yourself, one at a time.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(approve);
    await state.filter({ hasText: "approved" }).waitFor();
    await center(section, "start");
    await t.point(heading, { holdMs: 200 });
    await captionOutlined(t, "Approved. Yoma also saves the exact numbers you approved with it.", state);

    // Drift: a number changes after approval
    await t.point(number);
    await t.caption(
      "Say a new session is recorded later. Click the number to open its source, the goal's data.",
      {
        wait: false,
      },
    );
    await t.pause(3500);
    await t.click(number);
    await page.getByRole("heading", { name: "Goals", level: 1 }).waitFor();
    const goal = page.getByTestId("goal-data-1");
    await center(goal);
    await t.click(goal.locator("summary"));
    const form = page.getByTestId("data-form-1");
    await center(form);
    await t.caption("Add today's result for this goal.", { wait: false });
    await t.point(form.getByLabel("Date"), { holdMs: 300 });
    await form.getByLabel("Date").fill(asOfDay());
    await t.typeSlow(form.getByLabel("Percent correct"), "90", { delayMs: 200 });
    await t.click(form.getByTestId("data-form-1-submit"));
    await goal.getByText(asOfDay()).first().waitFor();
    await t.pause(800);

    await t.caption("Now back to the plan. Click Alpha Testchild at the top to return to the client.", {
      wait: false,
    });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(1200);
    await t.click(page.getByRole("link", { name: "← Alpha Testchild" }).first());
    await page.waitForURL(/\/clients\/[^/]+$/);
    const planLink = page.locator(`a[href="${planUrl}"]`).first();
    await center(planLink);
    await t.caption("Then open the plan from the Treatment plans list.", { wait: false });
    await t.click(planLink);
    await page.waitForURL(new RegExp(`${planUrl}$`));
    const drift = section.getByTestId(`drift-${key}`);
    await drift.waitFor();
    await center(section, "start");
    await t.point(drift.locator("strong").first());
    await t.caption(
      "The approved text keeps the number you approved. Yoma flags that the live value has changed.",
    );
    await t.point(drift.locator("li").first());
    await t.caption("It shows the old value and the new one side by side.");
    await t.caption(
      "The plan can't be exported until you look again. When you agree, click Re-approve with new values.",
      {
        wait: false,
      },
    );
    await t.pause(3000);
    await t.click(section.getByTestId(`reapprove-${key}`));
    await drift.waitFor({ state: "detached" });
    await center(section, "start");
    await t.point(sentence);
    await t.caption("The section is approved again, now with the new number.");

    // Pre-submission audit
    const audit = page.getByTestId("audit-panel");
    await center(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.point(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.caption(
      "At the bottom is the pre-submission audit. It checks the whole plan against the payor's rules.",
    );
    const counts = audit.locator("p").first();
    await t.point(counts.locator(".muted"), { holdMs: 200 });
    await captionOutlined(
      t,
      "Blocking problems, like goals or sections not yet approved, must be fixed before you can export.",
      audit.locator(".badge.fail").first(),
    );
    const failRow = audit.locator("tr").first();
    await t.point(failRow.locator("td").nth(1), { holdMs: 200 });
    await captionOutlined(
      t,
      "Each line says what's wrong. Goal lines clear once you approve those goals on the client's Goals page.",
      failRow,
    );
    const warnRow = audit
      .locator("tr")
      .filter({ has: page.locator(".badge.warn") })
      .first();
    await center(warnRow);
    await t.point(warnRow.locator("td").nth(1), { holdMs: 200 });
    await captionOutlined(
      t,
      "Further down are warnings, things to check by hand. They don't stop export, but read each one.",
      warnRow,
    );

    await t.finish(
      "You can start a plan, draft and edit sections, approve each one, re-approve changed numbers, and use the audit.",
    );
  },
});
