/**
 * Parent intake: opening a client's intake, filling answers, saving a draft, the safety flags it
 * feeds, the restricted questions that are never sent to the AI, and submitting. Signed in as the
 * synthetic BCBA (only a BCBA enters the intake and sees the restricted questions). A new fictional
 * client is created off camera so the intake starts empty.
 */
import type { Locator, Page } from "playwright";
import { USERS } from "../auth";
import { defineTour, readingMs, type Tour } from "../tour";

/** Scrolls an element to the middle of the screen, clear of the caption bar at the bottom. */
async function center(target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await target.page().waitForTimeout(700);
}

/**
 * Adds empty room under the page (tour only, nothing in the app changes) so the buttons at the very
 * bottom of a form can scroll up above the caption bar.
 */
async function roomBelow(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "main { padding-bottom: 120px; }";
      document.head.appendChild(s);
    });
  });
}

/**
 * Shows the caption asking for a click on a link that leaves the page, points at the link, and
 * clicks only once the caption has been up for its full reading time, so the caption never outlives
 * the page. After the click the outline is moved off screen at once, so it is not left over
 * whatever the page shows next.
 */
async function captionThenClick(t: Tour, text: string, target: Locator) {
  const start = Date.now();
  await t.caption(text, { wait: false });
  await t.point(target, { holdMs: 300 });
  const left = readingMs(text) - (Date.now() - start);
  if (left > 0) await t.pause(left);
  const page = target.page();
  await page.evaluate(() => (window as unknown as TourHooks).__tourRipple?.()).catch(() => {});
  await target.click();
  await hideOutline(page);
}

type TourHooks = {
  __tourRipple?: () => void;
  __tourHighlight?: (b: { x: number; y: number; width: number; height: number }) => void;
};

/** Moves the outline off screen (it would otherwise stay where it was for about a second). */
async function hideOutline(page: Page) {
  await page
    .evaluate(() =>
      (window as unknown as TourHooks).__tourHighlight?.({ x: -9999, y: -9999, width: 0, height: 0 }),
    )
    .catch(() => {});
}

export default defineTour({
  key: "intake",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;

    // Off camera: a new fictional client with an empty intake.
    const res = await page.request.post("/api/clients", {
      data: {
        firstName: "Echo",
        lastName: "Testchild",
        dob: "2022-03-14",
        serviceAddress: { line1: "8 Story Lane", city: "Example City", state: "GA", zip: "30000" },
        hasIep: false,
        events: [],
        guardians: [{ name: "Sam Testparent", relationship: "father", legalCustody: true, canSign: true }],
        fictional: true,
      },
    });
    if (!res.ok()) throw new Error(`Could not create the tour client (${res.status()})`);

    await roomBelow(page);
    await t.begin();

    await t.caption("Parent intake is where you record what the family told you at the first visit.");
    await t.caption("Open the client. Here, a new client whose intake hasn't been started.", { wait: false });
    await t.click(page.getByRole("link", { name: "Echo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.pause(600);
    await t.caption("Click Intake.", { wait: false });
    await t.click(page.getByRole("link", { name: "Intake" }));
    await page.getByRole("heading", { name: "Parent intake" }).waitFor();
    await t.pause(600);

    await t.point(page.locator("p.muted").filter({ hasText: "Status:" }));
    await t.caption("You type in the answers from the family's completed intake form.");
    await t.caption("Every question needs an answer, or a tick in None / not applicable, before you submit.");

    // Background
    const field = (id: string) => page.locator(`[data-field="${id}"]`);
    const concerns = field("primary_concerns").locator("textarea");
    await center(concerns);
    await t.caption("Write the main concerns the way the family put them.", { wait: false });
    await t.typeSlow(concerns, "Hard to ask for what he wants. Long meltdowns when play time ends.", {
      delayMs: 45,
    });
    await t.pause(600);
    const provider = field("diagnosing_provider_type").locator("select");
    await t.caption("Some questions are a list to choose from.", { wait: false });
    await t.point(provider, { holdMs: 300 });
    await provider.selectOption("Developmental pediatrician");
    await t.pause(1500);

    // Medical, with a safety flag
    const meds = field("medications");
    await center(meds);
    await t.caption("If a question doesn't apply, tick None / not applicable so it counts as answered.", {
      wait: false,
    });
    await t.click(meds.getByLabel("None / not applicable"));
    await t.pause(1500);
    const allergy = field("severe_allergy");
    await center(allergy);
    await t.point(allergy.locator(".badge.warn"));
    await t.caption(
      "Questions marked safety matter for every visit. A Yes shows on the client page for staff.",
    );
    await t.click(allergy.getByRole("radio", { name: "Yes" }));
    await t.caption("Add a comment to say more.", { wait: false });
    await t.typeSlow(allergy.getByPlaceholder("Comment (optional)"), "Tree nuts");
    await t.pause(800);

    // Save draft (no autosave on this page)
    const saveDraft = page.getByRole("button", { name: "Save draft" });
    await center(saveDraft);
    await t.caption("This page doesn't save by itself. Click Save draft often, and before you leave.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(saveDraft);
    await page.getByRole("status").filter({ hasText: "Draft saved." }).waitFor();
    await t.point(page.getByRole("status"));
    await t.caption("Draft saved. You can come back later and carry on where you left off.");

    // Restricted questions
    const restricted = page.getByRole("heading", { name: "Family (restricted)" });
    await t.caption(
      "Now look at the Family section, higher up the page. These questions are handled differently.",
      {
        wait: false,
      },
    );
    await restricted.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "smooth" }));
    await t.pause(1200);
    await t.point(field("abuse_history").locator(".badge.danger"));
    await t.caption(
      "Abuse, suicidal statements, family psychiatric history and custody are marked restricted.",
    );
    await t.caption("Only a BCBA sees or answers them. Other team members never see these questions.");
    await t.caption("Yoma never sends these answers to the AI writing helper.");
    await t.caption("If a plan needs to mention them, you write those sentences yourself.");
    await t.caption(
      "The AI also never gets the child's name, birth date or member ID. It sees [Client] instead.",
    );
    const custody = field("custody_arrangement").locator("select");
    await t.caption("Answer them like any other question. Custody also decides who may sign the plan.", {
      wait: false,
    });
    await t.point(custody, { holdMs: 300 });
    await custody.selectOption("Joint legal custody");
    await t.pause(1800);

    // Submit
    const submit = page.getByRole("button", { name: "Submit intake" });
    await center(submit);
    await t.caption("When every question is answered, click Submit intake.", { wait: false });
    await t.pause(1200);
    await t.click(submit);
    const msg = page.getByRole("status");
    await msg.waitFor();
    await center(msg);
    await t.point(msg);
    await t.caption("Some questions are still empty, so nothing is submitted. Yoma lists each one for you.");
    await t.caption("A failed submit doesn't save either. Click Save draft to keep what you just typed.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("button", { name: "Save draft" }));
    await page.getByRole("status").filter({ hasText: "Draft saved." }).waitFor();
    await t.pause(800);
    await t.point(page.getByRole("status"));
    await t.caption("Then answer the rest, or mark them none, and submit again.");

    // What the intake feeds on the client page
    await captionThenClick(
      t,
      "To go back, click the client's name at the top of the page.",
      page.getByRole("link", { name: /Echo Testchild/ }).first(),
    );
    const flag = page.getByTestId("safety-flag").first();
    await flag.waitFor();
    await hideOutline(page);
    await t.caption("Back on the client page, the allergy now shows in the staff safety summary.", {
      wait: false,
    });
    await t.point(flag, { holdMs: 3500 });
    await t.point(page.locator("th", { hasText: "May sign" }));
    await t.caption("And with custody answered, Yoma can now show who may sign the plan.");

    await t.finish("You can record a parent intake, save it as you go, and know which answers stay private.");
  },
});
