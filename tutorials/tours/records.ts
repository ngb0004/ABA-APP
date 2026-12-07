/**
 * Session records, session import and right-of-access export. Signed in as the synthetic BCBA (only
 * BCBAs can produce a record export). On camera: Bravo's Records page, sessions one month at a time,
 * adding a session (the form clears and says Saved), importing the fictional CentralReach-style
 * sample (columns, clients and staff, row check, import, see the sessions, undo), then the client
 * record export (ZIP) for a fictional parent's request and the Record requests log, marked delivered.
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
    // "Undo this import?" is a browser confirm box; it is not drawn in the recording, so accept it.
    page.on("dialog", (d) => void d.accept());
    await t.begin();

    await t.caption("Open the client, here Bravo Testchild, then click Records.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.click(page.getByTestId("records-link"));
    await page.getByRole("heading", { name: "Records", level: 1 }).waitFor();
    await t.caption(
      "Records holds the facts behind every plan: insurance, diagnoses, authorizations and sessions.",
    );

    // Sessions by month
    const sessions = page.getByTestId("records-sessions");
    await center(sessions.getByRole("heading", { name: "Sessions" }));
    await page.evaluate(() => window.scrollBy({ top: 150, behavior: "smooth" }));
    await t.pause(700);
    await pointBeside(t, page.getByTestId("session-month-summary"));
    await t.caption("Sessions show one month at a time. This line adds up the month's sessions and units.");
    await t.caption("A unit is 15 minutes. These totals feed the utilization on the client's page.");
    await t.point(sessions.getByLabel("Month", { exact: true }));
    await t.caption("To see an earlier month, use the back arrow, or pick a month from this list.");

    // Add a session
    await t.caption("To record a session by hand, click Add a session.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByTestId("add-session"));
    const form = page.getByTestId("session-form");
    await center(form);
    await t.caption("Choose the service code, the date, the start time and the units.", { wait: false });
    await form.getByLabel("CPT code").selectOption("97153");
    const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
    await t.point(form.getByLabel("Date"), { holdMs: 300 });
    await form.getByLabel("Date").fill(today);
    await t.typeSlow(form.getByLabel("Units (15 min)"), "8", { delayMs: 200 });
    await t.caption("Staff go in as a short code, never a name. Then click Add session.", {
      wait: false,
    });
    await t.typeSlow(form.getByLabel("Staff code"), "RBT-A", { delayMs: 140 });
    await t.pause(1000);
    await t.click(form.getByTestId("session-form-submit"));
    const saved = form.getByTestId("session-form-saved");
    await saved.waitFor();
    await t.caption("It says Saved, and the form clears, keeping the date, ready for the next session.", {
      wait: false,
    });
    await pointBeside(t, saved);
    await t.pause(1500);
    await t.point(form.getByLabel("Units (15 min)"), { holdMs: 300 });
    // The form closes and the pointer moves on while the narrator finishes this line (no dead air).
    await t.caption("Because the form clears, a second click can't record the same session twice.", {
      wait: false,
    });
    await t.pause(1000);

    // Import sessions
    await t.click(page.getByTestId("add-session"));
    await form.waitFor({ state: "detached" });
    const importLink = page.getByTestId("import-sessions");
    await center(importLink);
    await t.point(importLink);
    await t.caption(
      "Does your team log sessions in another system, such as CentralReach? Then click Import sessions from a file.",
      { wait: false },
    );
    await t.pause(4500);
    await t.click(importLink);
    await page.getByRole("heading", { name: "Import sessions", level: 1 }).waitFor();
    await t.point(page.locator(".steps"));
    await t.caption("Importing takes a few short steps. Nothing is saved until you've checked each one.");
    await t.point(page.getByTestId("import-file"), { holdMs: 300 });
    await t.caption(
      "Choose the export file from the other system. Here we use a fictional sample shaped like a CentralReach export.",
      { wait: false },
    );
    await t.pause(3500);
    await t.click(page.getByTestId("import-sample-centralreach_sessions.csv"));
    const mapping = page.getByTestId("import-mapping");
    await mapping.waitFor();
    await t.point(mapping.locator(".alert.warn").first());
    await t.caption("Yoma guesses which system the file came from, and which column is which.");
    await center(page.getByTestId("mapping-date"));
    await t.point(page.getByTestId("mapping-date"));
    await t.caption("Every practice sets up its own report columns, so check each guess before going on.");
    const ignored = page.getByTestId("ignored-columns");
    await center(ignored);
    await pointBeside(t, ignored);
    await t.caption("Session notes are never imported. Then click Confirm columns.", { wait: false });
    await t.pause(2500);
    await t.click(page.getByTestId("confirm-mapping"));

    await page.getByTestId("import-matching").waitFor();
    await t.point(page.getByTestId("client-match-0"));
    await t.caption("Confirm which name in the file is this client. Rows for other clients are skipped.");
    await center(page.getByTestId("staff-role-0"));
    await t.point(page.getByTestId("staff-role-0"), { holdMs: 300 });
    await t.caption(
      "Then the staff. Give each person the code you already use, so supervision is counted right.",
      {
        wait: false,
      },
    );
    await t.typeSlow(page.getByTestId("staff-code-0"), "RBT-A", { delayMs: 100 });
    await t.typeSlow(page.getByTestId("staff-code-1"), "RBT-M", { delayMs: 100 });
    await t.typeSlow(page.getByTestId("staff-code-2"), "BCBA-1", { delayMs: 100 });
    await t.caption("Click Confirm and check rows.", { wait: false });
    await t.pause(1000);
    await t.click(page.getByTestId("check-rows"));

    const counts = page.getByTestId("import-counts");
    await counts.waitFor();
    await pointBeside(t, counts);
    await t.caption("Now every row in the file is listed, with what will happen to it.", { wait: false });
    await t.pause(2000);
    await center(page.getByTestId("import-row-5"));
    await pointBeside(t, page.getByTestId("import-row-5").locator("td").nth(1));
    await t.caption("A cancelled appointment isn't a session, so it's left out. So are other clients' rows.");
    const commit = page.getByTestId("commit-import");
    await center(commit);
    await t.point(commit);
    await t.caption("Only rows marked Ready are imported. When the list looks right, click Import.", {
      wait: false,
    });
    await t.pause(3500);
    await t.click(commit);
    const result = page.getByTestId("import-result");
    await result.waitFor();
    await t.point(result.locator(".alert").first());
    await t.caption("The sessions are saved. Click See the sessions to check them in the month view.", {
      wait: false,
    });
    await t.pause(3500);
    await t.click(page.getByTestId("open-month"));
    await page.waitForURL(/#sessions$/);
    const importedMonth = new URL(page.url()).searchParams.get("month");
    const imported = page.getByTestId("session-source").filter({ hasText: "Imported" }).first();
    await center(imported);
    await pointBeside(t, imported);
    await t.caption("Each imported session names its row in the file, so you can always trace it back.");

    await t.caption("Imported the wrong file? Go back to Import sessions.", { wait: false });
    await t.pause(1200);
    await t.click(page.getByTestId("import-sessions"));
    const history = page.getByTestId("import-history");
    await history.waitFor();
    await center(history);
    await pointBeside(t, history.locator("tbody tr").first());
    await t.caption("Every import is listed here. Undo removes all of its sessions at once.", {
      wait: false,
    });
    await t.pause(3500);
    await t.click(history.getByRole("button", { name: "Undo" }));
    await history.getByText("Undone").first().waitFor();
    await pointBeside(t, history.getByText("Undone").first());
    await t.caption("The import is marked Undone, and all of its sessions are removed.", { wait: false });
    await t.pause(1500);

    // Show the month again: the imported rows are gone.
    // The caption goes up as soon as Records opens, so the voice covers picking the month.
    await t.click(page.getByRole("link", { name: /Bravo Testchild: Records/ }));
    await page.getByRole("heading", { name: "Records", level: 1 }).waitFor();
    const monthSelect = page.getByTestId("records-sessions").getByLabel("Month", { exact: true });
    await center(monthSelect);
    await t.caption("Back on Records, that month no longer has any imported sessions.", { wait: false });
    await t.point(monthSelect, { holdMs: 300 });
    if (importedMonth && (await monthSelect.inputValue()) !== importedMonth) {
      await monthSelect.selectOption(importedMonth);
      await page.waitForURL(new RegExp(`month=${importedMonth}`));
      await t.pause(600);
    }
    const summary = page.getByTestId("session-month-summary");
    await pointBeside(t, summary);
    await t.pause(1500);

    // Record export
    await t.click(page.getByTestId("overview-link"));
    const actions = page.getByRole("button", { name: "Actions for client" });
    await actions.waitFor();
    await t.caption(
      "Families have a right to a copy of their child's record. Yoma puts it together for you.",
    );
    await t.caption("Open the menu next to the client's name, and choose Client record export.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(actions);
    await t.click(page.getByRole("menuitem", { name: "Client record export…" }));
    const dialog = page.getByRole("dialog", { name: "Client record export" });
    await dialog.waitFor();
    await t.point(dialog.locator("p.muted").first());
    await t.caption(
      "Only BCBAs can do this, because the copy includes everything, even private intake history.",
    );
    await t.caption("Write down who asked, how they're related to the child, and when they asked.", {
      wait: false,
    });
    await t.typeSlow(dialog.getByLabel("Who asked"), "Jordan Testparent");
    await t.point(dialog.getByLabel("Relationship to the client"), { holdMs: 300 });
    await dialog.getByLabel("Relationship to the client").selectOption("parent");
    await t.point(dialog.getByLabel("Requested on"));
    await t.caption("The copy is due within 30 days, so Yoma tracks the due date. Click Produce export.", {
      wait: false,
    });
    await t.pause(4000);
    await t.click(dialog.getByRole("button", { name: "Produce export" }));
    const done = dialog.getByTestId("record-export-done");
    await done.waitFor({ timeout: 120_000 });
    await t.point(done.locator("p").first());
    await t.caption(
      "You get one zip file: the record as a PDF, plus spreadsheets of sessions, goal data and scores.",
    );
    await t.caption("Click Download to save it. Every download is logged, so you can show who got a copy.", {
      wait: false,
    });
    await t.pause(1500);
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await t.click(done.getByTestId("record-export-download"));
    await download;
    await t.click(done.getByRole("button", { name: "Close" }));

    // Record requests log
    const panel = page.getByTestId("record-requests");
    await center(panel);
    await pointBeside(t, panel.getByTestId("record-request-due"));
    await t.caption("The request is listed under Record requests, with a countdown to its due date.");
    await t.point(panel.getByRole("button", { name: "Actions for record request" }));
    await t.caption(
      "When the family has the copy, choose Mark delivered from this menu to close the request.",
    );

    await t.finish(
      "You can browse sessions by month, add or import sessions, and give a family a copy of the record on time.",
    );
  },
});
