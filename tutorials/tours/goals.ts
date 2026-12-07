/**
 * Writing and managing goals: the client's Goals page, the category checks, adding a goal from a
 * suggestion, editing it (it saves as you type), approving it, removing a goal added by mistake,
 * and discontinuing a goal that already has data. Signed in as the synthetic BCBA, on Alpha.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, readingMs, type Tour } from "../tour";

type Box = { x: number; y: number; width: number; height: number };

/** The day the tour server treats as today (the template's seed date). */
function asOfDay(): string {
  return readFileSync(path.join(__dirname, "../../.next-tour/tour-as-of"), "utf8").trim();
}

/** The on-screen box of the first `text` inside `container` (a word inside a longer paragraph). */
async function textBox(container: Locator, text: string): Promise<Box> {
  const box = await container.evaluate((root, needle) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const at = n.textContent?.indexOf(needle) ?? -1;
      if (at < 0) continue;
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + needle.length);
      const b = r.getBoundingClientRect();
      return { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    return null;
  }, text);
  if (!box) throw new Error(`textBox(): "${text}" not found`);
  return box;
}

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

/**
 * Shows a caption and keeps an outline on `target` while it is read. Called as
 * `outlined(t).caption("...", target)` so the narrator finds the line in this file and speaks it
 * before recording (it looks for `.caption("...")` calls).
 */
const outlined = (t: Tour) => ({
  async caption(text: string, target: Locator | Box) {
    await t.caption(text, { wait: false });
    await outline(t, target, readingMs(text.replace(/\s+/g, " ").trim()));
  },
});

/** Scrolls an element to the middle of the screen, clear of the caption bar at the bottom. */
async function center(target: Locator, block: "center" | "start" = "center") {
  await target.evaluate((el, b) => el.scrollIntoView({ block: b, behavior: "smooth" }), block);
  await target.page().waitForTimeout(900);
}

export default defineTour({
  key: "goals",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    const goalCards = page.locator('div.panel[id^="goal-"]');
    const cardNamed = (name: string) =>
      goalCards.filter({ has: page.getByRole("heading", { level: 2, name: new RegExp(`^${name}`) }) });
    const menuOf = (card: Locator) => card.getByRole("button", { name: /^Actions for / });

    await t.begin();

    // Open the Goals page
    await t.caption("Each client has their own goals. Open the client, then click Goals.", { wait: false });
    await t.pause(1000);
    await t.click(page.getByRole("link", { name: "Alpha Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.click(page.getByRole("link", { name: "Goals", exact: true }));
    await page.getByRole("heading", { name: "Goals", level: 1 }).waitFor();

    await t.point(page.getByRole("heading", { name: "Required goal categories" }));
    await t.caption(
      "This box checks that the client has the kinds of goals payors expect, like communication and caregiver goals.",
    );
    await t.point(page.getByRole("heading", { name: "Goal suggestions" }));
    await t.caption(
      "Suggestions come from the child's confirmed VB-MAPP and ABLLS-R scores. The lowest areas are good places to start.",
    );

    // Add a goal from a suggestion
    const addSocial = page.getByRole("button", { name: /^Add Social Skills/ }).first();
    await t.caption("To add a goal, click + Add goal next to a suggestion.", { wait: false });
    await t.click(addSocial);
    const social = cardNamed("Social Skills");
    await social.waitFor();
    await center(social, "start");
    await t.caption(
      "The new goal appears at the bottom of the list as a draft, written from the goal library.",
    );
    // Park the pointer at the start of the sentence and outline the number, so it stays readable.
    const objectiveText = social
      .locator(":scope > div")
      .filter({ has: page.locator("a.sourced") })
      .first();
    await t.point(objectiveText, { holdMs: 200 });
    await outlined(t).caption(
      "Underlined numbers come from the goal's own settings and data. Yoma fills them in; nobody retypes them.",
      social.locator("a.sourced").nth(1),
    );
    const rationale = social.locator(":scope > div").filter({ hasText: "(no data yet)" }).first();
    await t.point(rationale, { holdMs: 200 });
    await outlined(t).caption(
      "No data yet is not a mistake. The baseline fills in by itself once the goal has data.",
      await textBox(rationale, "(no data yet)"),
    );
    const warn = social.locator(".alert.warn").first();
    await t.point(warn);
    await t.caption(
      "A yellow note lists what is still open: words in square brackets, which you fill in, and the baseline, which data fills in.",
    );

    // Edit (autosave)
    await t.caption("To change the wording, open the goal's menu and choose Edit goal.", { wait: false });
    await t.click(menuOf(social));
    await t.click(page.getByRole("menuitem", { name: "Edit goal" }));
    const dialog = page.getByRole("dialog", { name: /^Edit / });
    const objective = dialog.getByLabel(/^Objective/);
    await objective.waitFor();
    // Select one {{…}} code so it shows highlighted, with the pointer on the box's label.
    await objective.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("{{goal.");
      el.focus();
      el.setSelectionRange(at, el.value.indexOf("}}", at) + 2);
    });
    await t.point(dialog.locator(`label[for="${await objective.getAttribute("id")}"]`), { holdMs: 200 });
    await outlined(t).caption(
      "Codes in double curly brackets are numbers Yoma fills in from the goal's data. Leave them as they are.",
      objective,
    );
    await t.caption(
      "[Client] turns into the child's name by itself. Other square brackets, like [30], are yours to replace.",
      {
        wait: false,
      },
    );
    await objective.evaluate((el: HTMLTextAreaElement) => {
      const at = el.value.indexOf("[30]");
      el.focus();
      el.setSelectionRange(at, at + 4);
      el.scrollTop = 0;
    });
    await t.pause(2500);
    await objective.pressSequentially("ten", { delay: 160 });
    const status = dialog.getByRole("status");
    const done = dialog.getByRole("button", { name: "Done" });
    // Short (one-line) captions while the dialog is open, so Done and the save status stay visible.
    await t.point(done, { holdMs: 200 });
    await status.filter({ hasText: "Saved" }).waitFor();
    await outlined(t).caption(
      "There is no Save button. See Saved next to Done? Yoma saves as you type.",
      status,
    );
    const mastery = dialog.getByLabel("Mastery %");
    await t.caption("Mastery criteria live here too. Let's raise Mastery % to 90.", { wait: false });
    await t.point(mastery, { holdMs: 300 });
    await mastery.click();
    await mastery.press("ControlOrMeta+a");
    await mastery.pressSequentially("90", { delay: 220 });
    await status.filter({ hasText: "Saved" }).waitFor();
    await t.pause(1500);
    await t.caption("Click Done when the goal reads the way you want.", { wait: false });
    await t.pause(1200);
    await t.click(done);
    await dialog.waitFor({ state: "hidden" });
    await center(social, "start");
    await t.point(objectiveText, { holdMs: 200 });
    await outlined(t).caption(
      "The goal now reads 90%, and the bracket is filled. Only the baseline is left, and data fills it in.",
      social.locator("a.sourced", { hasText: "90%" }).first(),
    );

    const settings = social.getByLabel("Settings (comma separated)");
    await center(settings);
    await t.caption("The boxes under each goal save as you type too. Here we add where the goal is taught.", {
      wait: false,
    });
    await t.typeSlow(settings, "home, clinic", { delayMs: 110 });
    const recordStatus = social.getByTestId(/^goal-record-status-/);
    await t.point(recordStatus);
    await recordStatus.filter({ hasText: "Saved" }).waitFor();
    await t.pause(1000);

    // Approve
    const approve = social.getByRole("button", { name: "Approve goal" });
    await center(approve);
    await t.caption(
      "When you're happy with it, click Approve goal. Only a BCBA can approve, and a later change sends it back to draft.",
      { wait: false },
    );
    await t.pause(2500);
    await t.click(approve);
    await social.locator(".badge.approved").first().waitFor();
    await center(social, "start");
    await t.point(social.getByRole("heading", { level: 2 }).first(), { holdMs: 200 });
    await outlined(t).caption("The goal is now approved.", social.locator(".badge.approved").first());
    await t.point(social.locator(".alert.warn").first());
    await t.caption(
      "A missing baseline doesn't stop you approving a goal. It must fill in from data before the plan can be exported.",
    );

    // Remove a goal added by mistake
    await center(page.getByRole("heading", { name: "Goal suggestions" }), "start");
    await t.caption("Now say you add the wrong suggestion by mistake.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByRole("button", { name: /^Add Tacting/ }).first());
    const tact = cardNamed("Tacting");
    await tact.waitFor();
    await center(tact, "start");
    await t.caption("A goal with no data yet can be removed completely. Open its menu and choose Remove.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(menuOf(tact));
    const removeItem = page.getByRole("menuitem", { name: "Remove", exact: true });
    await t.point(removeItem);
    await t.caption("Yoma asks you to confirm. Click OK, and the goal is gone.", { wait: false });
    page.once("dialog", (d) => {
      setTimeout(() => void d.accept(), 2500);
    });
    await removeItem.click();
    await tact.waitFor({ state: "detached" });
    await t.pause(1200);

    // Discontinue a goal with history
    const listener = cardNamed("Listener Responding");
    await center(listener, "start");
    const details = listener.locator("details").first();
    const data = details.locator("summary").first();
    await t.caption(
      "This goal already has months of data. Click Data to add a session's result or fix a wrong one.",
      {
        wait: false,
      },
    );
    await t.pause(2500);
    await center(data);
    await t.click(data);
    const form = details.locator("form").first();
    await center(form, "start");
    await t.caption(
      "Enter the date, the percent correct and, if you like, the trials. Then click Add data point.",
      {
        wait: false,
      },
    );
    await t.point(form.getByLabel("Date"), { holdMs: 300 });
    await form.getByLabel("Date").fill(asOfDay());
    await t.typeSlow(form.getByLabel("Percent correct"), "40", { delayMs: 220 });
    await t.typeSlow(form.getByLabel("Trials"), "10", { delayMs: 220 });
    await t.click(form.getByRole("button", { name: "Add data point" }));
    const newest = details.locator("tr").first();
    await newest.filter({ hasText: asOfDay() }).waitFor();
    await t.pause(600);
    await t.point(newest.locator("td").first(), { holdMs: 200 });
    await outlined(t).caption(
      "The new result is at the top of the list. The most recent ten are shown.",
      newest,
    );
    await t.point(newest.getByRole("button", { name: "Delete" }));
    await t.caption(
      "If an entry is wrong, you would click Delete next to it and enter it again. We'll keep this one.",
    );
    const graph = listener.locator("svg").first();
    await center(graph);
    await t.point(listener.getByRole("heading", { level: 2 }).first(), { holdMs: 200 });
    await outlined(t).caption("The graph updates by itself. The new point is at the far right.", graph);
    await t.click(data);
    const baseline = listener.getByTestId(/^baseline-/);
    await center(baseline);
    await t.point(listener.getByText(/^Data collection method/), { holdMs: 200 });
    await outlined(t).caption(
      "The baseline is the starting level. Once locked, it stays put as new data comes in.",
      baseline,
    );
    await t.point(listener.getByLabel("Projected mastery"));
    await t.caption(
      "Keep the projected mastery date and status current here. Plans and reports read them from this page.",
    );
    await center(listener, "start");
    await t.caption(
      "A goal with history is never deleted, so its data stays on record. Watch what Remove does.",
      { wait: false },
    );
    await t.pause(2500);
    await t.click(menuOf(listener));
    await t.click(page.getByRole("menuitem", { name: "Remove…" }));
    const why = page.getByRole("dialog", { name: /can't be removed$/ });
    await why.waitFor();
    await t.pause(500); // let the dialog finish opening before pointing into it
    await t.point(why.getByText(/can't be removed/).last());
    await t.caption("Yoma explains why it can't be removed, to keep the data on record.");
    await t.caption("Instead, you discontinue it, with a reason. Click OK, then open the menu again.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(why.getByRole("button", { name: "OK" }));
    await t.click(menuOf(listener));
    await t.click(page.getByRole("menuitem", { name: "Discontinue…" }));
    const disc = page.getByRole("dialog", { name: /^Discontinue / });
    await disc.waitFor();
    await t.caption("Write the reason. It is shown with the goal in progress reports.", { wait: false });
    await t.typeSlow(disc.getByLabel(/^Reason/), "Family asked to focus on requesting first.", {
      delayMs: 30,
    });
    await t.point(disc.getByLabel("Date discontinued"));
    await t.caption("The date starts as today. Change it if needed.");
    await t.click(disc.getByRole("button", { name: "Discontinue goal" }));
    await disc.waitFor({ state: "hidden" });
    await center(listener, "start");
    await t.point(listener.locator('[data-testid^="discontinued-"]').first());
    await t.caption("The goal is marked discontinued, with its date and reason. Its graph and data stay.");
    await t.point(menuOf(listener));
    await t.caption("If plans change, Resume in the same menu brings the goal back.");

    await t.finish(
      "You can add, edit and approve goals, remove a goal added by mistake, and discontinue one with history.",
    );
  },
});
