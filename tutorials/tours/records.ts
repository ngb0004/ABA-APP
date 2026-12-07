/**
 * Session records and right-of-access export. Signed in as the synthetic BCBA (only BCBAs can
 * produce a record export). On camera: Bravo's Records page, browsing sessions one month at a time,
 * adding a session, where goal data lives, then the client record export (ZIP) for a fictional
 * parent's request and the Record requests log with its due date, marked delivered.
 */
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

/** Scrolls an element to the middle of the screen, clear of the caption bar. */
async function center(loc: Locator) {
  await loc.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await loc.page().waitForTimeout(800);
}

/**
 * Outlines an element, with the pointer resting just to its left so the value being explained stays
 * readable (t.point() puts the pointer on top of the element).
 */
async function pointBeside(t: Tour, loc: Locator) {
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  if (!box) return;
  const inner = t as unknown as {
    state: { cursor: { x: number; y: number } | null };
    render(): Promise<void>;
  };
  const x = Math.round(box.x - 26);
  const y = Math.round(box.y + Math.min(box.height / 2, 14));
  inner.state.cursor = { x, y };
  await inner.render();
  await t.page.mouse.move(x, y, { steps: 12 });
  await t.pause(650);
  await t.page.evaluate(
    (b) => (window as { __tourHighlight?: (b: unknown) => void }).__tourHighlight?.(b),
    box,
  );
  await t.pause(700);
}

export default defineTour({
  key: "records",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    await t.begin();

    await t.caption("Open the client whose records you want to see.", { wait: false });
    await t.pause(2500);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.caption("Then click Records.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByTestId("records-link"));
    await page.getByRole("heading", { name: "Records", level: 1 }).waitFor();

    await t.caption(
      "Records holds the facts behind every plan: insurance, diagnoses, authorizations and sessions.",
    );
    const auths = page.getByTestId("records-authorizations");
    await center(auths);
    await pointBeside(t, auths.locator(".list-row").first());
    await t.caption("Each authorization lists the units the payor approved for each service code.");

    // Sessions by month
    const sessions = page.getByTestId("records-sessions");
    await center(sessions.getByRole("heading", { name: "Sessions" }));
    await page.evaluate(() => window.scrollBy({ top: 150, behavior: "smooth" }));
    await t.pause(700);
    await t.point(sessions.getByRole("heading", { name: "Sessions" }));
    await t.caption("Sessions are shown one month at a time, starting with the newest month.");
    await pointBeside(t, page.getByTestId("session-month-summary"));
    await t.caption("This line adds up the month: how many sessions, and the units for each service code.");
    await t.caption("A unit is 15 minutes. These totals feed the utilization on the client page.");
    await t.caption("To look at an earlier month, click the back arrow.", { wait: false });
    await t.pause(2000);
    await t.click(sessions.getByRole("button", { name: "Previous month with sessions" }));
    await t.pause(800);
    const month = sessions.getByLabel("Month", { exact: true });
    await t.point(month);
    await t.caption(
      "The list and totals change to that month. You can also pick any month from this list. Each month shows how many sessions it has.",
      {
        wait: false,
      },
    );
    const options = await month
      .locator("option")
      .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    await t.pause(2200);
    if (options.length > 2) {
      await month.selectOption(options[2]!);
      await t.pause(1500);
    }
    await t.point(sessions.locator("tbody tr").first());
    await t.caption(
      "Each row is one session: the date, service code, start time, units, staff code and where.",
    );

    // Add a session
    await t.caption("To record a session, click Add a session.", { wait: false });
    await t.pause(1800);
    await t.click(page.getByTestId("add-session"));
    const form = page.getByTestId("session-form");
    await center(form);
    await t.caption("Choose the authorization and service code, then the date, start time and units.", {
      wait: false,
    });
    await form.getByLabel("CPT code").selectOption("97153");
    await t.point(form.getByLabel("Date"));
    await form.getByLabel("Date").fill(await page.evaluate(() => new Date().toISOString().slice(0, 10)));
    await t.pause(1200);
    await t.typeSlow(form.getByLabel("Units (15 min)"), "8", { delayMs: 200 });
    await t.caption("Staff go in as a short code, never a name.", { wait: false });
    await t.typeSlow(form.getByLabel("Staff code"), "RBT-A", { delayMs: 140 });
    await t.pause(1200);
    await t.caption("Click Add session to save it.", { wait: false });
    await t.pause(1500);
    const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
    await t.click(form.getByTestId("session-form-submit"));
    await page.waitForURL(/month=/);
    await page.waitForLoadState("networkidle").catch(() => {});
    const newRow = sessions
      .locator("tbody tr")
      .filter({ hasText: today })
      .filter({ hasText: "RBT-A" })
      .first();
    await newRow.waitFor();
    await t.pause(800);
    await t.caption("Click Close to put the form away.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByTestId("add-session"));
    await form.waitFor({ state: "detached" });
    await center(sessions.getByRole("heading", { name: "Sessions" }));
    await page.evaluate(() => window.scrollBy({ top: 150, behavior: "smooth" }));
    await t.pause(700);
    await pointBeside(t, newRow);
    await t.caption("The session is saved, and the list opens the month it belongs to.", { wait: false });
    await t.pause(2200);
    await pointBeside(t, page.getByTestId("session-month-summary"));
    await t.pause(1500);
    await pointBeside(t, newRow);
    await t.pause(600);

    // Goal data
    await t.caption("Goal data, the scores from each session, lives on the Goals page.", { wait: false });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(800);
    await t.click(page.getByRole("link", { name: /Bravo Testchild/ }).first());
    await page.getByRole("heading", { level: 1 }).waitFor();
    const goalsLink = page.getByRole("link", { name: "Goals", exact: true }).first();
    await t.pause(800);
    await t.click(goalsLink);
    const data = page.getByTestId("goal-data-1");
    await data.waitFor();
    const graph = data.locator("xpath=preceding-sibling::*[1]");
    await center(graph);
    await t.point(graph);
    await t.caption("Each goal shows a graph of its data. Open Data to add a point or see the latest ones.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(data.locator("summary"));
    await center(data.locator("table").last());
    await t.point(data.locator("table").last().locator("tr").first());
    await t.caption("Sessions and goal data both go into the client's record, and into its export.");

    // Record export
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.click(page.getByRole("link", { name: /Bravo Testchild/ }).first());
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.caption("Families have a right to a copy of their child's record. Yoma makes the copy for you.");
    await t.caption("Open the client's menu, the three dots next to the name.", { wait: false });
    await t.pause(2000);
    await t.click(page.getByRole("button", { name: "Actions for client" }));
    await t.click(page.getByRole("menuitem", { name: "Client record export…" }));
    const dialog = page.getByRole("dialog", { name: "Client record export" });
    await dialog.waitFor();
    await t.point(dialog.locator("p.muted").first());
    await t.caption(
      "Only BCBAs can do this. The copy includes everything on record, even private intake history.",
    );
    await t.caption("First, record who asked, how they are related to the child, and the date they asked.", {
      wait: false,
    });
    await t.typeSlow(dialog.getByLabel("Who asked"), "Jordan Testparent");
    await t.point(dialog.getByLabel("Relationship to the client"));
    await dialog.getByLabel("Relationship to the client").selectOption("parent");
    await t.point(dialog.getByLabel("Requested on"));
    await t.caption("The copy is due within 30 days of the request, so Yoma tracks the due date for you.");
    await t.caption("Click Produce export. Yoma gathers the record into one ZIP file.", { wait: false });
    await t.pause(2200);
    await t.click(dialog.getByRole("button", { name: "Produce export" }));
    const done = dialog.getByTestId("record-export-done");
    await done.waitFor({ timeout: 120_000 });
    await t.point(done.locator("p").first());
    await t.caption(
      "It holds the record as a PDF, spreadsheets of sessions, goal data and scores, and past packets.",
    );
    await t.caption("Click Download to save it. Every download is logged as a disclosure.", { wait: false });
    await t.pause(2200);
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await t.click(done.getByTestId("record-export-download"));
    await download;
    await t.pause(800);
    await t.click(done.getByRole("button", { name: "Close" }));

    // Record requests log
    const panel = page.getByTestId("record-requests");
    await center(panel);
    await t.point(panel.getByRole("heading", { name: "Record requests" }));
    await t.caption("The request now appears under Record requests on the client page.");
    await pointBeside(t, panel.getByTestId("record-request-due"));
    await t.caption("It shows when the copy is due, and counts down until you mark it delivered.");
    await t.caption("Once the family has the copy, open the row's menu and choose Mark delivered.", {
      wait: false,
    });
    await t.pause(2200);
    await t.click(panel.getByRole("button", { name: "Actions for record request" }));
    await t.click(page.getByRole("menuitem", { name: "Mark delivered…" }));
    const delivered = page.getByRole("dialog", { name: "Mark the record request delivered" });
    await delivered.waitFor();
    await t.caption("Enter the day it was delivered and how it was sent.", { wait: false });
    await t.point(delivered.getByLabel("How"));
    await delivered.getByLabel("How").selectOption("portal");
    await t.pause(2000);
    await t.click(delivered.getByRole("button", { name: "Mark delivered" }));
    await panel.getByText("delivered").first().waitFor();
    await t.point(panel.locator("tbody tr").first());
    await t.caption("The request is closed as delivered.");
    await t.caption("To find a past copy, click Exports produced.", { wait: false });
    await t.pause(1800);
    await t.click(panel.locator("summary").filter({ hasText: "Exports produced" }));
    const past = panel.locator("details li").first();
    await past.waitFor();
    await pointBeside(t, past.locator("a"));
    await t.caption("Each copy is listed by when it was made. Click the date to download that copy again.");

    await t.finish(
      "You can browse sessions by month, record a session, and give a family a copy of the record on time.",
    );
  },
});
