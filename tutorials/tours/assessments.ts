/**
 * Assessments: the client's Assessments page, the Add assessment menu and its assessment list,
 * importing a score report (a fictional Vineland-3 PDF) and checking every number, the VB-MAPP
 * grid and its workbook import (a fictional sample workbook, reviewed and then discarded: its
 * Administration 1 is older than Alpha's, and saving would replace Alpha's newer one), and the
 * six-month window a new plan uses to choose assessments. Signed in as the synthetic BCBA, on
 * Alpha Testchild.
 */
import { USERS } from "../auth";
import { defineTour } from "../tour";

export default defineTour({
  key: "assessments",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    await t.begin();

    // The Assessments page
    await t.caption("Assessment scores feed your plans and reports. Start by opening the client.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("link", { name: "Alpha Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.caption("Click Assessments to see every assessment on record for this child.", { wait: false });
    await t.pause(1200);
    await t.click(page.getByTestId("assessments-link"));
    await page.getByRole("heading", { name: "Assessments", level: 1 }).waitFor();

    const groups = page.getByTestId("assessment-group");
    // Lift the cards above the caption box so the caption does not cover what it describes.
    await t.scrollBy(200);
    await t.point(groups.first().getByTestId("assessment-row").first(), { holdMs: 300 });
    await t.caption(
      "Each assessment shows its date, who gave it and its main scores. Repeats are grouped to show progress.",
    );
    await t.point(
      groups
        .first()
        .locator(".badge")
        .filter({ hasText: /^(draft|confirmed)$/ })
        .first(),
    );
    await t.caption(
      "This green confirmed badge means the scores are locked. Only confirmed scores go into plans.",
    );
    await t.caption("An entry still being checked shows draft instead, and can still be changed.");

    // Import a score report
    await t.caption("To add one, click Add assessment. You can type the scores in, or import a file.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("button", { name: /^Add assessment/ }));
    await t.point(page.getByRole("menuitem", { name: "Enter scores…" }), { holdMs: 1200 });
    await t.click(page.getByRole("menuitem", { name: "Import a file…" }));
    const dialog = page.getByRole("dialog", { name: "Import a file" });
    const type = dialog.getByRole("combobox", { name: "Assessment", exact: true });
    await t.point(type, { holdMs: 300 });
    await t.caption(
      "First pick the assessment from this list. It has VB-MAPP, ABLLS-R, AFLS, Vineland and more.",
    );
    await type.selectOption({ label: "Vineland-3" });
    await t.pause(800);
    await t.caption("Then upload the score report: a PDF, a photo, Excel, Word or a text file.");
    const sample = dialog.getByRole("combobox", { name: /load a fictional sample file/ });
    await t.point(sample, { holdMs: 300 });
    await t.caption("Here we load a fictional sample report instead of a real file.", { wait: false });
    await sample.selectOption("vineland3_scores.pdf");
    await t.pause(1500);
    await t.click(dialog.getByRole("button", { name: "Load sample" }));
    await page.getByRole("heading", { name: "Review score import" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});

    await t.point(page.locator(".page-sub"), { holdMs: 300 });
    await t.caption(
      "Yoma reads the numbers without AI and lists them here. Nothing is saved until you confirm.",
    );
    await t.scrollBy(330);
    const abc = page.locator("[data-testid=import-score][data-scale=abc]");
    await t.point(abc.getByTestId("import-score-source"), { holdMs: 300 });
    await t.caption(
      "Under each score, Yoma shows where in the file it found the number, so you can compare.",
    );
    await t.caption(
      "Compare each number with the report, then tick Checked. There is no check-all, on purpose.",
      {
        wait: false,
      },
    );
    await t.click(page.locator("#import-abc-checked"));
    const boxes = page.locator(
      "[data-testid=import-score] input[type=checkbox]:not(:checked):not([disabled])",
    );
    await t.click(boxes.first(), { holdMs: 300 });
    await t.caption("Work down the list one score at a time until every number is checked.", { wait: false });
    while ((await boxes.count()) > 0) {
      const box = boxes.first();
      await box.scrollIntoViewIfNeeded();
      await box.check();
      await t.pause(350);
    }
    const missing = page.getByText(/^Not found in the file \(\d+\)/);
    await t.caption("Scores Yoma could not find are listed here. Click to open the list.", { wait: false });
    await t.click(missing, { holdMs: 600 });
    const blank = page.locator("details[open] [data-testid=import-score] input[type=number]").first();
    await blank.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await t.pause(900);
    await t.point(blank, { holdMs: 300 });
    await t.caption(
      "Their boxes are blank. If the report does have one of these scores, type it in and tick Checked.",
    );

    const by = page.locator("#import-administeredBy");
    await t.point(by, { holdMs: 300 });
    await t.caption("Check the date, and add your initials. Use initials or a staff code, never a name.", {
      wait: false,
    });
    await t.typeSlow(by, "AS", { delayMs: 200 });
    await t.pause(1500);
    const strip = page.getByTestId("import-strip-phi");
    if (await strip.count()) {
      await t.caption("If the file had a name or birth date in it, tick this box. Those are never stored.", {
        wait: false,
      });
      await t.click(strip);
    }
    const confirm = page.getByTestId("confirm-assessment-import");
    await t.point(confirm, { holdMs: 300 });
    await t.caption(
      "When every number is checked, confirm. The scores are saved, locked and signed by you.",
      {
        wait: false,
      },
    );
    await t.pause(2500);
    await t.click(confirm);
    await page.getByRole("heading", { name: "Assessments", level: 1 }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await t.scrollBy(200);
    const vineland = groups.filter({ has: page.getByRole("heading", { name: /^Vineland-3/ }) });
    await t.point(vineland.getByTestId("assessment-row").first(), { holdMs: 300 });
    await t.caption("The Vineland-3 is now confirmed, and marked as imported from a file.");
    await t.caption("Plans use only scores you confirmed. The AI never makes up a number.");

    // VB-MAPP grid and workbook import
    const vb = groups.filter({ hasText: "VB-MAPP" }).getByRole("link", { name: /administration 1/ });
    await t.point(vb, { holdMs: 300 });
    await t.caption("VB-MAPP works a little differently. Click its date to open the milestone grid.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(vb);
    await page.getByRole("heading", { name: "VB-MAPP Milestones" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await t.point(page.locator("#admin-1 svg").first(), { holdMs: 300 });
    await t.caption(
      "Yoma draws this grid from the stored scores. Each administration gets its own color, shown in the key.",
    );
    const upload = page.getByTestId("vbmapp-upload");
    await t.point(upload, { holdMs: 300 });
    await t.caption(
      "To add or update administrations, upload your VB-MAPP Excel workbook. Macros are never run.",
    );
    const wb = page.getByRole("combobox", { name: /load a fictional sample workbook/ });
    await t.point(wb, { holdMs: 300 });
    await t.caption("Here we load a fictional sample workbook.", { wait: false });
    await wb.selectOption("sample_B_level1.xlsm");
    await t.pause(1500);
    await t.click(page.getByTestId("sample-workbooks").getByRole("button", { name: "Load sample" }));
    await page.getByRole("heading", { name: /^Review import/ }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});

    await t.point(page.getByTestId("recomputed-total").first(), { holdMs: 300 });
    await t.caption(
      "Yoma adds up the totals itself from the grid. The workbook's own total is only compared.",
    );
    await t.point(page.getByRole("heading", { name: /^Validation flags/ }), { holdMs: 300 });
    await t.caption("Flags point out cells worth a second look, such as a score with gaps around it.");
    const admin = page.getByRole("heading", { name: /^Administration \d+$/, level: 3 }).first();
    await t.point(admin, { holdMs: 300 });
    await t.caption(
      "Saving replaces any administration here with the same number, even a newer one. Yoma does not warn you.",
    );
    await t.point(page.getByText(/^Test date:/).first(), { holdMs: 300 });
    await t.caption("So check the administration number and test date first.");
    await t.caption(
      "This sample's Administration 1 is older than the one Alpha already has. Saving would replace it.",
    );
    const discard = page.getByRole("button", { name: "Discard" });
    await discard.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await t.pause(900);
    await t.point(page.getByTestId("confirm-import"), { holdMs: 300 });
    await t.caption("When the workbook is right, you would click save. Nothing is stored until you do.");
    await t.caption("Here we click Discard instead, so Alpha's newer scores stay as they are.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(discard);
    await page.getByRole("heading", { name: "VB-MAPP Milestones" }).waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await t.point(page.getByText(/^Date \d{4}-\d{2}-\d{2} · tester/).first(), { holdMs: 300 });
    await t.caption("The grid is unchanged. None of the discarded workbook's scores were saved.");

    // The six-month window in a plan
    await t.caption("When you start a plan, Yoma chooses which assessments it uses. Let's see how.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("link", { name: /← Assessments/ }));
    await page.getByRole("heading", { name: "Assessments", level: 1 }).waitFor();
    await t.click(page.getByRole("link", { name: /← Alpha Testchild/ }));
    await page.getByTestId("new-initial-plan").waitFor();
    await t.point(page.getByTestId("new-initial-plan"), { holdMs: 300 });
    await t.caption("On the client page, click Start initial plan.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByTestId("new-initial-plan"));
    await page.waitForURL(/\/plans\//);
    await page.waitForLoadState("networkidle").catch(() => {});
    const panel = page.getByTestId("plan-assessments");
    await t.click(panel.locator("summary"));
    await t.point(panel.getByTestId("plan-assessments-window"), { holdMs: 300 });
    await t.caption(
      "By default, a plan uses the confirmed assessments given in the six months before it started.",
    );
    await t.scrollBy(220);
    const old = panel.getByTestId("plan-assessment").filter({ hasText: /^Vineland-3/ });
    await t.point(old, { holdMs: 300 });
    await t.caption(
      "Older ones, like this Vineland-3, start unticked. Tick any you still want the plan to use.",
    );
    await t.point(panel.getByTestId("plan-assessment").filter({ hasText: "VB-MAPP" }).first(), {
      holdMs: 300,
    });
    await t.caption("Verified VB-MAPP administrations are always used.");

    await t.finish(
      "You can import and check assessment scores, read the VB-MAPP grid, and see what a plan uses.",
    );
  },
});
