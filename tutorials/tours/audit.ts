/**
 * The audit log: what it records (who, what, when, on which record, including every AI call), the
 * filter for automatic record reads and writes, and why it matters. A reauthorization plan for
 * Bravo is created off camera; on camera the BCBA drafts and approves one section and then finds
 * both actions in the log.
 */
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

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

    await t.begin();
    await t.point(page.getByRole("heading", { name: "Audit log" }));
    await t.caption("The audit log is a permanent record of who did what in Yoma, and when.");
    await t.caption("Only BCBAs can open it. It covers everyone in your practice.");

    const head = page.locator("thead");
    await t.point(head.getByRole("columnheader", { name: "When" }));
    await t.caption("Each row is one action: when it happened, who did it, and what they did.");
    await t.point(head.getByRole("columnheader", { name: "Record" }));
    await t.caption("Record shows which item was touched, by a short ID, never by the client's name.");
    await t.point(page.locator("tbody tr").filter({ hasText: "Auth: login" }).first());
    await t.caption("Your own sign-in from a moment ago is already here.");

    await t.caption("Let's do some work, then come back and find it in the log.", { wait: false });
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    const planLink = page.getByRole("link", { name: "Reauthorization plan" });
    await show(t, planLink);
    await t.caption("Open Bravo's reauthorization plan.", { wait: false });
    await t.click(planLink);

    const section = page.getByTestId(`section-${SECTION}`);
    await show(t, section.locator("h2, h3").first());
    await t.caption("Click Draft with AI. The AI writes a first draft of this one section.", { wait: false });
    await t.click(section.getByTestId(`draft-${SECTION}`));
    await section.getByText("Redraft with AI").waitFor({ timeout: 30_000 });
    await show(t, section.locator(".section-body"));
    await t.caption(
      "Every number in the draft comes from your data. The AI is never allowed to make one up.",
    );
    await t.caption("Read it, mark each required item, then approve the section yourself.", { wait: false });
    const items = section.getByRole("radio", { name: "Addressed" });
    for (let i = 0; i < (await items.count()); i++) {
      await t.click(items.nth(i), { holdMs: 300 });
      await t.pause(600);
    }
    await t.click(section.getByTestId(`approve-${SECTION}`));
    await section.getByTestId(`state-${SECTION}`).filter({ hasText: "approved" }).waitFor();
    await t.point(section.getByTestId(`state-${SECTION}`));
    await t.caption("The section is approved. Now open the Audit log again.", { wait: false });
    await t.pause(1500);
    await t.click(nav.getByRole("link", { name: "Audit log" }));
    await page.getByRole("heading", { name: "Audit log" }).waitFor();

    const rows = page.locator("tbody tr");
    const aiRow = rows.filter({ hasText: "Ai: call" }).first();
    await t.point(rows.first());
    await t.caption("Newest actions come first. Your approval is at the top, with your name and the time.");
    await t.point(aiRow);
    await t.caption("Every AI request is logged too: who asked, for which section, and when.");
    // Pointer on the action, outline on the details, so the pointer does not cover them.
    await t.point(aiRow.locator("td").nth(2), { holdMs: 0 });
    const meta = await aiRow.locator("code").boundingBox();
    await page.evaluate(
      (b) => (window as unknown as { __tourHighlight?: (b: unknown) => void }).__tourHighlight?.(b),
      meta,
    );
    await t.caption("On the right, the details name the AI model and the section it wrote.");
    await t.caption("The client shows only as an ID, never by name. No other client details are kept.");

    await t.point(page.getByTestId("audit-show-auto"));
    await t.caption("By default the log hides the routine reads and saves Yoma does in the background.");
    await t.caption("Click Show record reads and writes to see every single one.", { wait: false });
    await t.pause(2000);
    await t.click(page.getByTestId("audit-show-auto"));
    await page.getByTestId("audit-hide-auto").waitFor();
    await t.point(rows.nth(2));
    await t.caption("Now even each time a record was opened or saved is listed. This view is much longer.");
    await t.point(page.getByTestId("audit-hide-auto"));
    await t.caption("Click Hide record reads and writes to go back to the shorter list.", { wait: false });
    await t.pause(2000);
    await t.click(page.getByTestId("audit-hide-auto"));
    await page.getByTestId("audit-show-auto").waitFor();
    await t.caption("Back to the short list.");

    await t.caption("No one can edit or delete an entry, not even a BCBA. That's what makes it trustworthy.");
    await t.caption(
      "HIPAA asks you to track who looked at or changed health information. This log is that record.",
    );
    await t.caption("If a payor or an auditor asks who approved a plan and when, the answer is here.");

    const recap = "You can read the audit log, find AI requests and approvals, and show every record read.";
    await t.finish(recap);
  },
});
