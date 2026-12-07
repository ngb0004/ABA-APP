import path from "node:path";
import { expect, test } from "@playwright/test";
import { login, openClient } from "./helpers";

const sample = (name: string) => path.join(process.cwd(), "fixtures", "sessions", name);

test("a BCBA imports the CentralReach-like export for one client, sees the sessions in the month view, and undoes it", async ({
  page,
}) => {
  page.on("dialog", (d) => void d.accept());
  await login(page, "bcba@sample-practice.test");
  const id = await openClient(page, "Bravo Testchild");
  await page.goto(`/clients/${id}/records`);
  await page.getByTestId("import-sessions").click();
  await page.waitForURL(/\/records\/import$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Import sessions");

  // 1. The file (the bundled fictional sample: its dates move to fall inside the seeded authorization).
  await page.getByTestId("import-file").setInputFiles(sample("centralreach_sessions.csv"));

  // 2. Columns: a best guess the person checks.
  const mapping = page.getByTestId("import-mapping");
  await expect(mapping).toContainText("This looks like an export from CentralReach");
  await expect(mapping).toContainText("our guesses can be wrong");
  await expect(page.getByTestId("import-profile")).toHaveValue("centralreach");
  await expect(page.getByTestId("mapping-date")).toHaveValue("Date of Service");
  await expect(page.getByTestId("mapping-start")).toHaveValue("Time Worked From");
  await expect(page.getByTestId("mapping-serviceCode")).toHaveValue("Procedure Code");
  await expect(page.getByTestId("ignored-columns")).toContainText("Notes (notes are never imported)");
  await expect(page.getByTestId("sample-note")).toBeVisible();
  await page.getByTestId("confirm-mapping").click();

  // 3. Clients and staff: this client's name is matched; the others are skipped here.
  const matching = page.getByTestId("import-matching");
  await expect(matching).toContainText("Testchild, Bravo (SYN-CR-1002)");
  await expect(page.getByTestId("client-match-0")).toHaveValue(id);
  await expect(page.getByTestId("client-match-1")).toHaveValue("__skip");
  await expect(matching).toContainText("Team member: Riley Sample (RBT)");
  await expect(page.getByTestId("staff-role-0")).toHaveValue("RBT");
  await page.getByTestId("staff-code-0").fill("RBT-A");
  await page.getByTestId("staff-code-1").fill("RBT-M");
  await expect(page.getByTestId("staff-role-2")).toHaveValue("BCBA");
  await page.getByTestId("staff-code-2").fill("BCBA-1");
  await page.getByTestId("check-rows").click();

  // 4. Every row with its status: Bravo's four completed sessions are ready.
  await expect(page.getByTestId("import-counts")).toContainText("4 ready");
  await expect(page.getByTestId("import-row-5")).toContainText('Status "Cancelled"');
  await expect(page.getByTestId("import-row-7")).toContainText("Skipped");
  await page.getByTestId("commit-import").click();

  // 5. Imported: open the month and see the sessions with their source row.
  await expect(page.getByTestId("import-result")).toContainText("Imported 4 sessions");
  await page.getByTestId("open-month").click();
  await page.waitForURL(/\/records\?month=\d{4}-\d{2}#sessions$/);
  const sessions = page.getByTestId("records-sessions");
  await expect(sessions).toContainText("Imported (file row 2)");
  await expect(sessions).toContainText("RBT-A");
  await expect(sessions).toContainText("3:30 PM");
  const monthUrl = page.url();

  // Undo the whole import from the history.
  await page.goto(`/clients/${id}/records/import`);
  const history = page.getByTestId("import-history");
  await expect(history).toContainText("CentralReach");
  await expect(history).toContainText("4 still recorded");
  await history.getByRole("button", { name: "Undo" }).click();
  await expect(history).toContainText("Undone");
  await page.goto(monthUrl);
  await expect(page.getByTestId("records-sessions")).not.toContainText("Imported (file row");
});

test("the practice-level import reads the Catalyst-like sample and lists every client in the file", async ({
  page,
}) => {
  await login(page, "coordinator@sample-practice.test");
  await page.goto("/clients");
  await page.getByTestId("import-sessions-practice").click();
  await page.waitForURL(/\/sessions\/import$/);
  await page.getByTestId("import-sample-catalyst_sessions.csv").click();
  await expect(page.getByTestId("import-profile")).toHaveValue("catalyst");
  await expect(page.getByTestId("mapping-clientName")).toHaveValue("Learner");
  await page.getByTestId("confirm-mapping").click();
  const matching = page.getByTestId("import-matching");
  await expect(matching).toContainText("Bravo Testchild");
  await expect(matching).toContainText("Alpha Testchild");
  await expect(matching).toContainText("Suggested by name");
  // Morgan isn't on the team and the file gives no credential: the role is chosen, never guessed.
  await expect(page.getByTestId("staff-role-1")).toHaveValue("");
  await expect(page.getByTestId("staff-role-needed")).toBeVisible();
  await expect(page.getByTestId("check-rows")).toBeDisabled();
  await page.getByTestId("staff-role-1").selectOption("RBT");
  // 97153 sessions need a staff code (supervision is counted per technician).
  await page.getByTestId("staff-code-0").fill("RBT-A");
  await page.getByTestId("staff-code-1").fill("RBT-M");
  await page.getByTestId("check-rows").click();
  await expect(page.getByTestId("import-counts")).toContainText("4 ready");
  await expect(page.getByTestId("import-counts")).toContainText("1 skipped");
});

test("after Add session the form clears (keeping the date) and says Saved, so a second click cannot duplicate it", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await openClient(page, "Bravo Testchild");
  await page.goto(`/clients/${id}/records`);
  await page.getByTestId("add-session").click();
  const se = page.getByTestId("session-form");
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  await se.getByLabel("CPT code").selectOption("97156");
  await se.getByLabel("Date").fill(day);
  await se.getByLabel("Start time").fill("19:00");
  await se.getByLabel("Units (15 min)").fill("2");
  await se.getByLabel("Provider role").selectOption("BCBA");
  await se.getByLabel("Staff code").fill("BCBA-1");
  await se.getByTestId("session-form-submit").click();
  await expect(se.getByTestId("session-form-saved")).toHaveText("Saved");
  await expect(se.getByLabel("Units (15 min)")).toHaveValue("");
  await expect(se.getByLabel("Staff code")).toHaveValue("");
  await expect(se.getByLabel("Date")).toHaveValue(day);
  // Submitting the cleared form is refused instead of recording the same session twice.
  await se.getByTestId("session-form-submit").click();
  await expect(se.getByRole("alert")).toBeVisible();
  const rows = page.getByTestId("records-sessions").locator("tbody tr", { hasText: "7:00 PM" });
  await expect(rows).toHaveCount(1);
});
