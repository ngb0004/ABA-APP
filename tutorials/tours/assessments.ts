/**
 * Assessments: the client's Assessments page (drafts, confirmed scores, repeats side by side, the
 * ABLLS-R skills grid), importing an ABLLS-R skills grid from a fictional sample file and checking it
 * section by section, then the VB-MAPP milestone grid and its workbook import, where Yoma asks before
 * replacing an administration already on file (reviewed, then discarded). Signed in as the synthetic
 * BCBA, on Bravo Testchild.
 */
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour } from "../tour";

/** Scrolls an element to the middle (or top) of the screen, clear of the caption bar. */
async function center(target: Locator, block: "center" | "start" = "center") {
  await target.evaluate((el, b) => el.scrollIntoView({ block: b, behavior: "smooth" }), block);
  await target.page().waitForTimeout(900);
}

/**
 * Scrolls so the bottom of `target` sits just above the caption bar, where the filled (lower) rows
 * of a skills grid are.
 */
async function showBottom(target: Locator) {
  await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const clear = window.innerHeight - 230; // keep the bottom edge above the caption bar
    window.scrollBy({ top: r.bottom - clear, behavior: "smooth" });
  });
  await target.page().waitForTimeout(900);
}

export default defineTour({
  key: "assessments",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    await t.begin();

    // The Assessments page
    await t.caption(
      "Assessment scores feed your plans and reports. Open the client, then click Assessments.",
      {
        wait: false,
      },
    );
    await t.pause(1200);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.click(page.getByTestId("assessments-link"));
    await page.getByRole("heading", { name: "Assessments", level: 1 }).waitFor();

    const groups = page.getByTestId("assessment-group");
    const group = (name: RegExp) => groups.filter({ has: page.getByRole("heading", { name }) });
    const afls = group(/^AFLS/);
    const vbmapp = group(/^VB-MAPP/);
    const ablls = group(/^ABLLS-R/);

    await t.point(afls.getByTestId("assessment-row").first(), { holdMs: 300 });
    await t.caption(
      "Every assessment is listed here, newest first, with its date, who gave it, and its main scores.",
    );
    await t.point(
      afls
        .locator(".badge")
        .filter({ hasText: /^draft$/ })
        .first(),
    );
    await t.caption("This one still says draft. A draft can still be changed, and plans don't use it yet.");
    await center(vbmapp, "start");
    await t.point(
      vbmapp
        .locator(".badge")
        .filter({ hasText: /^confirmed$/ })
        .first(),
    );
    await t.caption(
      "Confirmed means you checked the scores and locked them. Only confirmed scores go into plans.",
    );
    await t.point(vbmapp.getByTestId("assessment-progress"));
    await t.caption(
      "When a test is repeated, the results sit side by side, so you see the change at a glance.",
    );

    const grid = ablls.getByTestId("ablls-grid");
    await center(ablls, "start");
    await t.point(grid.locator("summary").first(), { holdMs: 300 });
    await showBottom(grid.locator("svg").first());
    await t.caption(
      "For the ABLLS-R, Yoma draws a skills grid from the item scores. Each filled box is a point the child earned.",
    );

    // Import an ABLLS-R skills grid
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(900);
    await t.caption("Now let's add a new ABLLS-R. Click Add assessment.", { wait: false });
    await t.pause(1200);
    await t.click(page.getByRole("button", { name: /^Add assessment/ }));
    await t.point(page.getByRole("menuitem", { name: "Enter scores…" }), { holdMs: 300 });
    await t.caption(
      "Enter scores lets you type them in. Import a file reads them from a report or spreadsheet.",
    );
    await t.click(page.getByRole("menuitem", { name: "Import a file…" }));
    const dialog = page.getByRole("dialog", { name: "Import a file" });
    const type = dialog.getByRole("combobox", { name: "Assessment", exact: true });
    await t.point(type, { holdMs: 300 });
    await t.caption(
      "Pick the assessment from this list. It has the VB-MAPP, ABLLS-R, AFLS, Vineland, and many more.",
    );
    await type.selectOption({ label: "ABLLS-R" });
    await t.pause(800);
    const sample = dialog.getByRole("combobox", { name: /load a fictional sample file/ });
    await t.point(sample, { holdMs: 300 });
    await t.caption("You would upload your own file here. For this video, we load a fictional sample grid.", {
      wait: false,
    });
    await sample.selectOption("ablls_r_grid.csv");
    await t.pause(2500);
    await t.click(dialog.getByRole("button", { name: "Load sample" }));
    await page.getByRole("heading", { name: "Review score import" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});

    await t.point(page.locator(".page-sub"), { holdMs: 300 });
    await t.caption("Yoma reads the numbers without AI. Nothing is saved until you check them and confirm.");
    const strip = page.getByTestId("import-strip-phi");
    await t.point(page.getByText(/contains a name and a date of birth/), { holdMs: 300 });
    await t.caption(
      "This sample has a name and birth date at the top. Yoma never reads or stores them, and asks you to confirm that.",
      { wait: false },
    );
    await t.pause(2500);
    await t.click(strip);

    const admins = page.getByTestId("grid-admin");
    const first = admins.nth(0);
    const second = admins.nth(1);
    await center(first, "start");
    await t.point(first.getByTestId("grid-admin-include"), { holdMs: 300 });
    await t.caption(
      "The file holds two administrations. The first is already on file, so it starts unticked and isn't saved twice.",
    );
    await t.point(page.locator("#grid-2-date"), { holdMs: 300 });
    const by = page.locator("#grid-2-by");
    await t.caption(
      "The second one is new. Check its date, then add your initials or a staff code, never a name.",
      {
        wait: false,
      },
    );
    await t.pause(2500);
    await t.typeSlow(by, "AS", { delayMs: 200 });
    await t.pause(1200);

    const sections = second.getByTestId("grid-section");
    const sectionA = second.locator("[data-testid=grid-section][data-section=A]");
    await center(sectionA, "start");
    await t.caption("Open each section and compare it with your file.", { wait: false });
    await t.click(sectionA.locator("summary"));
    await t.point(page.locator("#grid-2-A1"), { holdMs: 300 });
    await t.caption("Each box shows an item's score, and the most it can be.");
    const checkA = sectionA.getByTestId("grid-section-checked");
    await t.caption(
      "When a section matches, tick Checked against the file. There is no check-all, on purpose.",
      {
        wait: false,
      },
    );
    await t.pause(2500);
    await t.click(checkA);
    await t.pause(1500);
    await t.caption("Work through every scored section the same way.", { wait: false });
    const n = await sections.count();
    for (let i = 0; i < n; i++) {
      const s = sections.nth(i);
      const box = s.getByTestId("grid-section-checked");
      if (await box.isDisabled()) continue;
      if (await box.isChecked()) continue;
      if (!(await s.evaluate((d) => (d as HTMLDetailsElement).open))) await s.locator("summary").click();
      await box.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
      await t.pause(60);
      await box.check();
      await t.pause(60);
    }
    const confirm = page.getByTestId("confirm-assessment-import");
    await center(confirm);
    await t.point(second.getByTestId("grid-admin-total"), { holdMs: 300 });
    await t.caption("Yoma works out the section totals from the items itself, so you never add them up.");
    await t.point(confirm, { holdMs: 300 });
    await t.caption(
      "Once every section is checked, click Confirm administration. The scores are then locked.",
      {
        wait: false,
      },
    );
    await t.pause(3000);
    await t.click(confirm);
    await page.getByRole("heading", { name: "Assessments", level: 1 }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await center(ablls, "start");
    await t.point(ablls.getByTestId("assessment-row").first(), { holdMs: 300 });
    await t.caption("The new ABLLS-R is confirmed, and its scores are locked.");
    await showBottom(grid.locator("svg").first());
    await t.caption("Its grid now shows both tests, each in its own color, so progress stands out.");

    // VB-MAPP grid and workbook import
    await center(vbmapp, "start");
    const vbLink = vbmapp.getByRole("link", { name: /administration 2/ });
    await t.point(vbLink, { holdMs: 300 });
    await t.caption("The VB-MAPP has its own page. Click a date to open its milestone grid.", {
      wait: false,
    });
    await t.pause(2200);
    await t.click(vbLink);
    await page.getByRole("heading", { name: "VB-MAPP Milestones" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await t.point(page.locator("#admin-2 svg").first(), { holdMs: 300 });
    await t.caption(
      "Yoma draws this grid from the stored scores, with each administration in its own color.",
    );
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(900);
    const upload = page.getByTestId("vbmapp-upload");
    await t.point(upload, { holdMs: 300 });
    await t.caption(
      "To add a test, upload your VB-MAPP workbook. Macros are never run. Here we load a fictional sample.",
      { wait: false },
    );
    await t.pause(3500);
    const wb = page.getByRole("combobox", { name: /load a fictional sample workbook/ });
    await t.point(wb, { holdMs: 300 });
    await wb.selectOption("sample_B_level1.xlsm");
    await t.pause(1200);
    await t.click(page.getByTestId("sample-workbooks").getByRole("button", { name: "Load sample" }));
    await page.getByRole("heading", { name: /^Review import/ }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});

    await t.point(page.getByTestId("recomputed-total").first(), { holdMs: 300 });
    await t.caption(
      "Yoma adds up the total itself from the grid. The workbook's own total is only compared.",
    );
    await t.point(page.getByRole("heading", { name: /^Validation flags/ }), { holdMs: 300 });
    await t.caption("Flags point out cells worth a second look, like a date cell that holds a formula.");

    const conflict = page.getByTestId("import-conflict");
    await center(conflict);
    await t.point(conflict.locator("legend"), { holdMs: 300 });
    await t.caption(
      "This child already has an Administration 1. So Yoma stops and asks you, before anything is replaced.",
    );
    await t.point(conflict.getByTestId("keep-1"), { holdMs: 300 });
    await t.caption(
      "This test is older than the newest one on file. Numbers follow test dates, so Yoma suggests keeping what you have.",
    );
    await t.caption("If you choose Replace, Yoma spells out exactly what goes, and asks you to confirm it.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(conflict.getByLabel("Replace administration 1"));
    // Take the caption down so the confirmation sentence at the bottom of the page can be read.
    await t.clearCaption();
    await t.point(conflict.getByTestId("confirm-replace-1"), { holdMs: 3500 });
    await t.caption("We'll keep the one on file instead.", { wait: false });
    await t.pause(800);
    await t.click(conflict.getByTestId("keep-1"));
    const discard = page.getByRole("button", { name: "Discard" });
    await t.point(page.getByTestId("confirm-import"), { holdMs: 300 });
    await t.caption(
      "Nothing is stored until you click save. Here we click Discard, so the scores stay as they were.",
      {
        wait: false,
      },
    );
    await t.pause(3500);
    await t.click(discard);
    await page.getByRole("heading", { name: "VB-MAPP Milestones" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await t.point(page.locator("#admin-2").getByText("verified by BCBA").first(), { holdMs: 800 });

    await t.finish(
      "You can import and check ABLLS-R and other scores, read the grids, and bring in a VB-MAPP workbook safely.",
    );
  },
});
