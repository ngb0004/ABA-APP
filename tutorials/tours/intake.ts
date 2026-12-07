/**
 * Parent intake: opening a client's intake, filling answers, autosave, clearing an answer, the
 * safety flags it feeds, the restricted questions that are never sent to the AI, and submitting. Signed in as the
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
    await t.caption(
      "Its answers feed the staff safety summary, who may sign, and the background of the treatment plan.",
    );
    await t.caption("Open the client. Here, a new client whose intake hasn't been started.", { wait: false });
    await t.click(page.getByRole("link", { name: "Echo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.pause(600);
    const pending = page.getByTestId("signers-pending");
    await center(pending);
    await t.point(pending);
    await t.caption("Sam is marked May sign, but Yoma waits for the custody answer from the intake.");
    const tabs = page.getByTestId("client-tabs");
    await center(tabs);
    await t.caption("Click the Intake tab.", { wait: false });
    await t.click(tabs.getByRole("link", { name: "Intake" }));
    await page.getByRole("heading", { name: "Parent intake" }).waitFor();
    await t.pause(600);

    await t.point(page.locator("p.muted").filter({ hasText: "Status:" }));
    await t.caption("Type in the answers from the family's completed intake form.");
    await t.caption(
      "Before you submit, every question needs an answer, or a tick in None / not applicable.",
      { say: "Before you submit, every question needs an answer, or a tick in None, not applicable." },
    );

    // Background
    const field = (id: string) => page.locator(`[data-field="${id}"]`);
    const concerns = field("primary_concerns").locator("textarea");
    await center(concerns);
    await t.caption("Write the main concerns the way the family put them.", { wait: false });
    await t.typeSlow(concerns, "Hard to ask for things. Long meltdowns when play ends.", { delayMs: 30 });

    // Autosave: the line starts while Yoma is still saving, so there is no silent wait.
    const saved = page.getByTestId("intake-autosave");
    await t.caption(
      "You don't need to save. About a second after you stop typing, Yoma saves, and shows All changes saved.",
      { wait: false },
    );
    await center(saved);
    await saved.filter({ hasText: "All changes saved" }).waitFor();
    await t.point(saved, { holdMs: 2500 });
    await t.caption("So if you're called away, nothing you typed is lost.");

    const provider = field("diagnosing_provider_type").locator("select");
    await center(provider);
    await t.caption("Some questions are a list to choose from.", { wait: false });
    await t.point(provider, { holdMs: 300 });
    await provider.selectOption("Developmental pediatrician");
    await t.pause(1500);

    // Medical, with a safety flag
    const meds = field("medications");
    await center(meds);
    await t.caption("If a question doesn't apply, tick None / not applicable. That counts as an answer.", {
      wait: false,
      say: "If a question doesn't apply, tick None, not applicable. That counts as an answer.",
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

    // Clearing an answer
    const inhaler = field("inhaler");
    await center(inhaler);
    await t.caption("Now say you click Yes on the wrong question.", { wait: false });
    await t.click(inhaler.getByRole("radio", { name: "Yes" }));
    await t.pause(1200);
    const na = inhaler.getByLabel("None / not applicable");
    await t.caption("To clear it, tick None / not applicable, then untick it. The question is empty again.", {
      wait: false,
      say: "To clear it, tick None, not applicable, then untick it. The question is empty again.",
    });
    await t.click(na);
    await t.pause(900);
    await t.click(na);
    await t.pause(1500);
    await t.caption(
      "A cleared answer is removed when Yoma saves. So a mistaken Yes never shows as a safety warning.",
    );
    const sleep = field("sleep_difficulty").locator("select");
    await center(sleep);
    await t.caption("A list question works the same way. Say you pick an answer here by mistake.", {
      wait: false,
    });
    await t.point(sleep, { holdMs: 300 });
    await sleep.selectOption("often");
    await t.pause(1500);
    await t.caption("To clear it, choose the blank Choose… option at the top of the list.", {
      wait: false,
      say: "To clear it, choose the blank option at the top of the list.",
    });
    await t.point(sleep, { holdMs: 1200 });
    await sleep.selectOption("");
    await t.pause(2000);

    // Restricted questions
    const restricted = page.getByRole("heading", { name: "Family (restricted)" });
    await t.caption(
      "Now look at the Family section, further down. These questions are handled differently.",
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
      {
        say: "The AI also never gets the child's name, birth date or member ID. It only sees the word Client.",
      },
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
    await t.point(page.getByRole("button", { name: "Save draft" }));
    await t.caption("Save draft is still here if you'd like to save right away, before you step out.");
    await saved.filter({ hasText: "All changes saved" }).waitFor();
    await t.caption("When every question is answered, click Submit intake.", { wait: false });
    await t.pause(1200);
    await t.click(submit);
    const msg = page.getByRole("status");
    await msg.waitFor();
    await center(msg);
    await t.point(msg);
    await t.caption(
      "Some questions are still empty, so the intake isn't submitted yet. Yoma lists each one.",
    );
    await t.caption(
      "Your answers are kept as a draft. Fill in the rest, or mark them none, and submit again.",
    );

    // What the intake feeds on the client page
    await saved.filter({ hasText: "All changes saved" }).waitFor();
    const overview = tabs.getByRole("link", { name: "Overview" });
    await overview.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await t.pause(700);
    await captionThenClick(t, "Now go back to the client's Overview tab.", overview);
    const flag = page.getByTestId("safety-flag").first();
    await flag.waitFor();
    await hideOutline(page);
    await t.caption("The allergy now shows in the staff safety summary.", { wait: false });
    await t.point(flag, { holdMs: 3500 });
    await t.point(page.locator("th", { hasText: "May sign" }));
    await t.caption("And with custody answered, Sam is now listed as someone who may sign the plan.");

    await t.finish(
      "You can record a parent intake, let it save as you go, clear an answer, and know which answers stay private.",
    );
  },
});
