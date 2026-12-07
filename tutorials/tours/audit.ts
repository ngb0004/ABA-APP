/**
 * The audit log: what it records (who, what, when, on which record, including every AI call and
 * every "View as"), the plain-language action names, opening a row's full details, the filter for
 * automatic record reads and writes, and why it matters. A reauthorization plan for Bravo is created
 * off camera; on camera the BCBA drafts and approves one section and then finds both actions in the
 * log, and opens the AI call's details (model, section, a hash of the request; no client details).
 *
 * Off camera, before the title card: the BCBA views the app as Riley Sample (RBT) for a moment and
 * exits, so the log has a "View as" entry to point at.
 */
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

/** The tour's private overlay state, to place the pointer on one line of text (see pointAtLine()). */
type TourInternals = { state: { cursor: { x: number; y: number } | null }; render(): Promise<void> };

/**
 * Points at the one line of a <pre> block that contains `needle` (for example `"model":`): scrolls
 * that line to the upper middle of the screen, rests the pointer just right of it and outlines it.
 */
async function pointAtLine(t: Tour, pre: Locator, needle: string, holdMs = 700) {
  const page = t.page;
  const lineBox = () =>
    pre.evaluate((el, n) => {
      const text = el.textContent ?? "";
      const at = text.indexOf(n);
      if (at < 0) return null;
      const end = text.indexOf("\n", at);
      // Find the text node(s) covering [at, end) and measure that span.
      const range = document.createRange();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let offset = 0;
      let started = false;
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const len = node.textContent?.length ?? 0;
        if (!started && at < offset + len) {
          range.setStart(node, at - offset);
          started = true;
        }
        const stop = end < 0 ? text.length : end;
        if (started && stop <= offset + len) {
          range.setEnd(node, stop - offset);
          break;
        }
        offset += len;
      }
      const all = Array.from(range.getClientRects()).filter((r) => r.width > 0);
      if (!all.length) return null;
      // Only the first screen row: a long value (the hash) wraps onto the next row.
      const top = Math.min(...all.map((r) => r.top));
      const rects = all.filter((r) => r.top < top + 4);
      const x = Math.min(...rects.map((r) => r.left));
      const y = Math.min(...rects.map((r) => r.top));
      const right = Math.max(...rects.map((r) => r.right));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      return { x, y, width: right - x, height: bottom - y };
    }, needle);
  const first = await lineBox();
  if (!first) throw new Error(`pointAtLine(): "${needle}" not found`);
  await page.evaluate((dy) => window.scrollBy({ top: dy, behavior: "smooth" }), first.y - 260);
  await t.pause(700);
  const box = (await lineBox())!;
  const inner = t as unknown as TourInternals;
  const x = Math.round(Math.min(box.x + box.width + 20, (page.viewportSize()?.width ?? 1280) - 22));
  const y = Math.round(box.y + box.height / 2);
  inner.state.cursor = { x, y };
  await inner.render();
  await page.mouse.move(x, y, { steps: 12 });
  await t.pause(650);
  await page.evaluate(
    (b) =>
      (
        window as unknown as {
          __tourHighlight?: (b: { x: number; y: number; width: number; height: number }) => void;
        }
      ).__tourHighlight?.(b),
    { x: box.x - 4, y: box.y - 2, width: box.width + 8, height: box.height + 4 },
  );
  await t.pause(holdMs);
}

/** Scrolls an element to the middle of the screen (clear of the caption bar), then points at it. */
async function show(t: Tour, target: Locator, holdMs = 300) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await t.pause(700);
  await t.point(target, { holdMs });
}

const SECTION = "goal_summary";

export default defineTour({
  key: "audit",
  as: USERS.bcba,
  start: "/audit",
  async run(t) {
    const page = t.page;
    // Off camera: a reauthorization plan for Bravo to draft in.
    await page.goto("/clients");
    const bravoHref = await page.getByRole("link", { name: "Bravo Testchild" }).getAttribute("href");
    const created = await page.request.post(`/api/${bravoHref!.replace(/^\//, "")}/plans`, {
      data: { type: "reauth" },
    });
    if (!created.ok()) throw new Error(`Could not create the plan (${created.status()})`);
    // Off camera: a short read-only "View as" Riley, then back, so the log has one to show.
    await page.goto("/settings");
    const riley = page.locator('tr[data-member="rbt@sample-practice.test"]');
    await riley.getByRole("button", { name: "Actions for Riley Sample, RBT" }).click();
    await page.getByRole("menuitem", { name: "View as…" }).click();
    await page.getByTestId("view-as-start").click();
    await page.getByTestId("view-as-banner").waitFor();
    await page.getByTestId("view-as-exit").click();
    await page.getByRole("heading", { name: "Practice settings" }).waitFor();

    await t.begin();
    await t.point(page.getByRole("heading", { name: "Audit log" }));
    await t.caption("The audit log is a permanent record of who did what in Yoma, and when.");
    await t.caption("BCBAs and admins can open it. It covers everyone in your practice.");

    const head = page.locator("thead");
    const rows = page.locator("tbody tr");
    const actionCell = (name: string) =>
      rows.filter({ has: page.getByRole("cell", { name, exact: true }) }).first();
    await t.point(head.getByRole("columnheader", { name: "When" }));
    await t.caption("Each row is one action: when it happened, who did it, and what they did.");
    await show(t, actionCell("Signed in").locator('td[data-label="Action"]'));
    await t.caption("Actions you take are named in plain words. Your own sign-in from a moment ago is here.");
    await show(t, actionCell("View as: start").locator('td[data-label="Action"]'));
    await t.caption(
      "When an admin uses View as to see what a team member sees, that's logged under the admin's name.",
    );
    await show(t, head.getByRole("columnheader", { name: "Record" }));
    await t.caption("Record shows what kind of item was touched, and a short ID. Never the client's name.");
    await show(t, head.getByRole("columnheader", { name: "Details" }));
    await t.caption("Details holds the technical record, mostly IDs. You'll rarely need it.");

    await t.caption("Let's do some work, then come back and find it in the log.", { wait: false });
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    const planLink = page.getByTestId("overview-plan").getByRole("link", { name: "Reauthorization plan" });
    await show(t, planLink);
    await t.caption("Open Bravo's reauthorization plan.", { wait: false });
    await t.click(planLink);

    const section = page.getByTestId(`section-${SECTION}`);
    await show(t, section.locator("h2, h3").first());
    await t.caption("Click Draft with AI. The AI writes a first draft of this one section.", { wait: false });
    await t.click(section.getByTestId(`draft-${SECTION}`));
    await section.getByText("Redraft with AI").waitFor({ timeout: 30_000 });
    await show(t, section.locator(".section-body"));
    await t.caption("Read the draft, mark each required item, then approve the section yourself.", {
      wait: false,
    });
    const items = section.getByRole("radio", { name: "Addressed" });
    for (let i = 0; i < (await items.count()); i++) {
      await t.click(items.nth(i), { holdMs: 300 });
      await t.pause(500);
    }
    await t.click(section.getByTestId(`approve-${SECTION}`));
    await section.getByTestId(`state-${SECTION}`).filter({ hasText: "approved" }).waitFor();
    await t.point(section.getByTestId(`state-${SECTION}`));
    await t.caption("The section is approved. Now open the Audit log again.", { wait: false });
    await t.pause(1500);
    await t.click(nav.getByRole("link", { name: "Audit log" }));
    await page.getByRole("heading", { name: "Audit log" }).waitFor();

    await t.point(rows.first().locator('td[data-label="Action"]'));
    await t.caption("Newest actions come first. Your approval is at the top, with your name and the time.");
    const aiRow = actionCell("AI call");
    await t.point(aiRow.locator('td[data-label="Action"]'));
    await t.caption("Every AI request is logged too: who asked, for which part of the plan, and when.");
    const details = aiRow.getByTestId("audit-details");
    await t.caption("Click a row's details to open everything that was recorded about it.", { wait: false });
    await t.click(details.locator("summary"));
    await details.locator("pre").waitFor();
    const pre = details.locator("pre");
    await pointAtLine(t, pre, '"model":', 300);
    await t.caption(
      "The model line names the AI that wrote the draft. This practice build uses a test AI, so it reads mock.",
    );
    await pointAtLine(t, pre, '"section":', 300);
    await t.caption("The section line shows which part of the plan was drafted.");
    await pointAtLine(t, pre, '"promptHash":', 300);
    await t.caption(
      "The prompt hash is a fingerprint of the request. The request itself is not stored here.",
    );
    await t.caption("The client shows only as an ID. No names or other client details are kept here.");
    await t.click(details.locator("summary"));

    const showAuto = page.getByTestId("audit-show-auto");
    await show(t, showAuto);
    await t.caption("By default the log hides the routine reads and saves Yoma does in the background.");
    await t.caption("Click Show record reads and writes to see every single one.", { wait: false });
    await t.pause(1500);
    await t.click(showAuto);
    await page.getByTestId("audit-hide-auto").waitFor();
    await t.point(rows.nth(2).locator('td[data-label="Action"]'));
    await t.caption("Now each time a record was opened or saved is listed too. This view is much longer.");
    await t.caption("These automatic rows add a technical name in brackets. You can ignore it.");
    await show(t, page.getByTestId("audit-hide-auto"));
    await t.caption("Click Hide record reads and writes to go back to the shorter list.");
    await t.click(page.getByTestId("audit-hide-auto"));
    await page.getByTestId("audit-show-auto").waitFor();
    await t.pause(800);

    await t.caption("No one can edit or delete an entry, not even a BCBA. That's what makes it trustworthy.");
    await t.caption(
      "HIPAA asks you to track who looked at or changed health information. This log is that record.",
    );
    await t.caption("If a payor or an auditor asks who approved a plan and when, the answer is here.");

    await t.finish(
      "You can read the audit log, open an entry's details, and find AI requests and approvals.",
    );
  },
});
