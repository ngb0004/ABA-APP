import { expect, test, type Locator } from "@playwright/test";
import { authenticator } from "otplib";
import { buildDataset } from "../seed/synthetic/dataset";
import { clearTotpReplay } from "./db";
import { api, login, openClient } from "./helpers";

const BCBA_SECRET = buildDataset("2000-01-01").orgs[0]!.users.find((u) => u.role === "BCBA")!.totpSecret;

/** Fill a RecordForm field by its label (inputs carry ids, labels point at them). */
const fill = (form: Locator, label: string, value: string) =>
  form.getByLabel(label, { exact: true }).fill(value);
const pick = (form: Locator, label: string, option: string) =>
  form.getByLabel(label, { exact: true }).selectOption({ label: option });

test("a BCBA enters a fictional client end to end: details, insurance, diagnosis, authorization, attachment, session, goal data", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  await page.goto("/clients");
  await page.getByTestId("new-client").click();

  const f = page.getByTestId("new-client-form");
  await fill(f, "First name", "Delta");
  await fill(f, "Last name", "Testchild");
  await fill(f, "Date of birth", "2021-05-06");
  await fill(f, "Service address", "4 Fiction Way");
  await fill(f, "City", "Example City");
  await fill(f, "ZIP", "30000");
  // Without the fictional confirmation the server refuses.
  await f.getByTestId("new-client-form-submit").click();
  await expect(f.getByRole("alert")).toContainText("fictional");
  await f.getByLabel(/This client is fictional/).check();
  await f.getByTestId("new-client-form-submit").click();
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Delta Testchild");

  await page.getByTestId("records-link").click();
  await page.waitForURL(/\/records$/);

  await page.getByTestId("add-insurance").click();
  const ins = page.getByTestId("insurance-form");
  await pick(ins, "Payor", "Cigna / Evernorth");
  await fill(ins, "Member ID", "W12345");
  await ins.getByTestId("insurance-form-submit").click();
  await expect(ins.getByRole("alert")).toContainText("SYN-");
  await fill(ins, "Member ID", "SYN-CIG-404040");
  await pick(ins, "Plan type", "Commercial, self-funded employer (ERISA)");
  await pick(ins, "State plan was issued in", "GA");
  await ins.getByTestId("insurance-form-submit").click();
  await expect(page.getByTestId("records-insurance")).toContainText("SYN-CIG-404040");
  await expect(page.getByTestId("records-insurance")).toContainText(
    "Commercial, self-funded employer (ERISA) · issued in GA",
  );

  // A benefits check is recorded from the insurance row's ⋯ menu (no extra buttons on the row).
  const insPanel = page.getByTestId("records-insurance");
  await expect(insPanel.getByTestId("benefits-checked")).toHaveText("Benefits not checked yet");
  await insPanel.getByRole("button", { name: "Actions for insurance" }).click();
  await insPanel.getByRole("menuitem", { name: "Record benefits check" }).click();
  const bc = page.getByTestId("benefits-check-form");
  await pick(bc, "How", "Payor portal");
  await fill(bc, "Reference number", "REF-4040");
  await pick(bc, "ABA covered", "Yes");
  await pick(bc, "Prior authorization required", "Yes");
  await fill(bc, "Visit or hour limits", "Up to 40 hours per week");
  await bc.getByTestId("benefits-check-form-submit").click();
  // Identifiers are synthetic in v1.0, call references included.
  await expect(bc.getByRole("alert")).toContainText("SYN-");
  await fill(bc, "Reference number", "SYN-REF-4040");
  await bc.getByTestId("benefits-check-form-submit").click();
  await expect(insPanel.getByTestId("benefits-checked")).toContainText("Benefits last checked");
  await expect(insPanel.getByTestId("benefits-checked")).toContainText("(payor portal)");

  await page.getByTestId("add-diagnosis").click();
  const dx = page.getByTestId("diagnosis-form");
  await fill(dx, "ICD-10 code", "F84.0");
  await fill(dx, "DSM-5 code", "299.00");
  await fill(dx, "Diagnosis", "Autism spectrum disorder");
  await fill(dx, "Evaluation date", "2026-02-01");
  await dx.getByLabel("communication", { exact: true }).check();
  await dx.getByTestId("diagnosis-form-submit").click();
  await expect(page.getByTestId("records-diagnoses")).toContainText("F84.0");

  await page.getByTestId("add-authorization").click();
  const au = page.getByTestId("authorization-form");
  await pick(au, "Payor", "Cigna / Evernorth");
  await fill(au, "Authorization number", "SYN-AUTH-4040");
  await fill(au, "Start", "2026-09-01");
  await fill(au, "End", "2027-02-28");
  await au.getByRole("button", { name: "Add code" }).click();
  await au.getByLabel("CPT code", { exact: true }).selectOption("97153");
  await au.getByLabel("Units", { exact: true }).fill("80");
  await au.getByLabel("Per", { exact: true }).selectOption("week");
  await au.getByTestId("authorization-form-submit").click();
  await expect(page.getByTestId("records-authorizations")).toContainText("97153: 80 per week");

  await page.getByTestId("add-attachment").click();
  const at = page.getByTestId("attachment-form");
  await at.getByLabel("Kind").selectOption("diagnostic_evaluation");
  await fill(at, "Title", "Diagnostic evaluation");
  await at.getByTestId("attachment-form-submit").click();
  await expect(page.getByTestId("records-attachments")).toContainText("Diagnostic evaluation");

  await page.getByTestId("add-session").click();
  const se = page.getByTestId("session-form");
  await se.getByLabel("CPT code").selectOption("97153");
  await fill(se, "Date", "2026-09-02");
  await fill(se, "Units (15 min)", "8");
  await fill(se, "Staff code", "RBT-Q");
  await se.getByTestId("session-form-submit").click();
  await expect(page.getByTestId("records-sessions")).toContainText("RBT-Q");
  // Start times use the 12-hour clock (the form starts at 9:00 AM).
  await expect(page.getByTestId("records-sessions")).toContainText("9:00 AM");
  await expect(page.getByTestId("records-sessions")).not.toContainText("09:00");

  // The client page now shows the authorization and evaluates the payor's rules against it.
  await page.getByRole("link", { name: /Delta Testchild/ }).click();
  await expect(page.locator("#authorization")).toContainText("SYN-AUTH-4040");

  // The client's payor requirements: the insurance, its plan, the check history, and the rules.
  await page.getByTestId("requirements-link").click();
  await page.waitForURL(/\/requirements$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payor requirements");
  const req = page.getByTestId("requirements-insurance");
  await expect(req).toHaveCount(1);
  await expect(req.getByRole("heading", { level: 2 })).toContainText("Cigna / Evernorth");
  await expect(req.getByTestId("requirements-plan-type")).toHaveText(
    "Commercial, self-funded employer (ERISA)",
  );
  const history = req.getByTestId("benefits-history");
  await expect(history).toContainText("SYN-REF-4040");
  await expect(history).toContainText("Up to 40 hours per week");
  await expect(history).toContainText("payor portal");
  await expect(req.getByTestId("requirement-status").first()).toBeVisible();
  await expect(req.getByTestId("rule-quote").first()).not.toHaveAttribute("open", "");
  await expect(page.getByTestId("requirements-letters")).toContainText(
    "No requirements from confirmed payor letters",
  );
});

/** No sideways page scroll, and the element (when given) fits inside the viewport. */
async function fitsPhone(page: import("@playwright/test").Page, what: string, el?: Locator) {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, `${what}: page scrolls sideways`).toBeLessThanOrEqual(inner);
  if (el) {
    const box = (await el.boundingBox())!;
    expect(box.x, `${what}: left edge`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${what}: right edge`).toBeLessThanOrEqual(inner);
  }
}

test("payor requirements: no insurance, a funding conflict, rule terms in Details, and phone width", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const c = await api(page, "POST", "/api/clients", {
    firstName: "Echo",
    lastName: "Phonechild",
    dob: "2021-07-08",
    serviceAddress: { line1: "5 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
    fictional: true,
  });
  await page.goto(`/clients/${c.id}/requirements`);
  await expect(page.getByText("No insurance on file")).toBeVisible();
  await expect(page.getByTestId("requirements-insurance")).toHaveCount(0);

  await page.goto(`/clients/${c.id}/records`);
  await page.getByTestId("add-insurance").click();
  const ins = page.getByTestId("insurance-form");
  await pick(ins, "Payor", "Cigna / Evernorth");
  await fill(ins, "Member ID", "SYN-CIG-505050");
  await ins.getByTestId("insurance-form-submit").click();
  const insPanel = page.getByTestId("records-insurance");
  // Blank plan type: the row says what is missing.
  await expect(insPanel.getByTestId("plan-type")).toHaveText("Plan type: Not recorded");
  await insPanel.getByRole("button", { name: "Actions for insurance" }).click();
  await insPanel.getByRole("menuitem", { name: "Edit" }).click();
  const edit = page.getByRole("dialog");
  await edit.getByLabel("Plan type", { exact: true }).selectOption({ label: "Commercial, fully insured" });
  await edit.getByRole("button", { name: /Save/ }).click();
  await expect(insPanel.getByTestId("plan-type")).toHaveText("Plan type: Commercial, fully insured");

  // Phone width: the benefits check dialog fits on screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await fitsPhone(page, "records");
  await insPanel.getByRole("button", { name: "Actions for insurance" }).click();
  await insPanel.getByRole("menuitem", { name: "Record benefits check" }).click();
  const bc = page.getByTestId("benefits-check-form");
  await fitsPhone(page, "benefits check dialog", page.getByRole("dialog"));
  await pick(bc, "How", "Payor portal");
  await pick(bc, "ABA covered", "Yes");
  await pick(bc, "Prior authorization required", "Yes");
  await pick(bc, "Plan funding", "Self-funded employer (ERISA)");
  await bc.getByTestId("benefits-check-form-submit").click();
  await expect(insPanel.getByTestId("benefits-checked")).toContainText("Benefits last checked");

  await page.goto(`/clients/${c.id}/requirements`);
  await fitsPhone(page, "requirements");
  const req = page.getByTestId("requirements-insurance");
  await expect(req).toContainText("The latest benefits check disagrees with the plan type on record");
  // The rule's raw terms are behind Details; the row leads with what it means for this client.
  const row = req
    .locator("[data-rule]")
    .filter({ has: page.locator(".params-list") })
    .first();
  await expect(row.locator(".params-list")).toBeHidden();
  await row.getByTestId("requirement-details").locator("summary").click();
  await expect(row.locator(".params-list")).toBeVisible();

  // The Payor rules page and its report dialog fit on a phone too.
  await page.goto("/payors");
  await fitsPhone(page, "payor rules");
  const ga = page.locator('[data-payor="ga_medicaid"]');
  if (!(await ga.evaluate((el) => (el as HTMLDetailsElement).open)))
    await ga.locator("summary").first().click();
  const rule = ga.locator("[data-rule]").first();
  await rule.getByRole("button", { name: /^Actions for rule/ }).click();
  await rule.getByRole("menuitem", { name: "Report a problem" }).click();
  await fitsPhone(page, "report dialog", page.getByRole("dialog"));
  await expect(page.getByRole("dialog").getByLabel("What's wrong?")).toBeInViewport();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
});

test("goal data entry by an RBT, and practice settings and team by a BCBA", async ({ page, browser }) => {
  await login(page, "rbt@sample-practice.test");
  await page.goto("/clients");
  await page.getByRole("link", { name: "Alpha Testchild" }).click();
  await page.getByRole("link", { name: "Goals" }).click();
  const box = page.getByTestId("goal-data-1");
  await box.locator("summary").click();
  const form = page.getByTestId("data-form-1");
  // Today, so the new point is among the most recent ones listed (seeded data runs up to today).
  const today = new Date().toISOString().slice(0, 10);
  await form.getByLabel("Date").fill(today);
  await form.getByLabel(/Percent correct|Count per session|Minutes/).fill("60");
  await form.getByTestId("data-form-1-submit").click();
  await expect(box).toContainText(today);
  // RBTs do not see practice settings.
  expect((await page.request.put("/api/settings", { data: {} })).status()).toBe(403);

  await page.context().clearCookies();
  await login(page, "bcba@sample-practice.test");
  await page.getByRole("link", { name: "Settings" }).click();
  const s = page.getByTestId("settings-form");
  await s.getByLabel(/Submit reauths/).fill("28");
  // Assessments are due 30 days before the authorization ends unless the practice changes it (1-120).
  const due = s.getByLabel("Assessments due before authorization ends (days)");
  await expect(due).toHaveValue("30");
  await expect(s.getByLabel(/^Reassess this many days/)).toHaveCount(0);
  await due.fill("121");
  await s.getByTestId("settings-form-submit").click();
  await expect(s.getByRole("alert")).toBeVisible();
  await due.fill("25");
  // Times across the app show in the practice's zone: Eastern until chosen.
  await expect(s.getByLabel(/^Time zone/)).toHaveValue("America/New_York");
  // Common US zones first, then every other zone by region.
  await expect(
    s
      .getByLabel(/^Time zone/)
      .locator("optgroup")
      .first(),
  ).toHaveAttribute("label", "Common US zones");
  await expect(
    s.getByLabel(/^Time zone/).locator('optgroup[label="Europe"] option[value="Europe/London"]'),
  ).toHaveText("London (Europe/London)");
  // States served default to the office states (GA): chips with full names, not a wall of checkboxes.
  const picked = s.getByTestId("picked-statesServed");
  await expect(picked).toHaveText(/Georgia \(GA\)/);
  await expect(s.locator('input[type="checkbox"]')).toHaveCount(0);
  await s.getByLabel(/^Add to: States we serve/).selectOption("SC");
  await expect(picked).toContainText("South Carolina (SC)");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/settings") && r.request().method() === "PUT"),
    s.getByTestId("settings-form-submit").click(),
  ]);
  await page.reload();
  await expect(page.getByTestId("settings-form").getByLabel(/Submit reauths/)).toHaveValue("28");
  await expect(
    page.getByTestId("settings-form").getByLabel("Assessments due before authorization ends (days)"),
  ).toHaveValue("25");
  await expect(page.getByTestId("picked-statesServed")).toContainText("South Carolina (SC)");
  await page.goto("/payors");
  await expect(page.getByTestId("state-filter")).toContainText("GA, SC");
  await expect(page.locator('[data-state-group="SC"]')).toContainText("No payor rules for this state yet");
  // Clearing every state sticks (it does not come back as GA after a reload).
  await page.goto("/settings");
  const s2 = page.getByTestId("settings-form");
  await s2.getByRole("button", { name: "Remove Georgia (GA)" }).click();
  await s2.getByRole("button", { name: "Remove South Carolina (SC)" }).click();
  await expect(s2.getByTestId("picked-statesServed")).toHaveText("None chosen");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/settings") && r.request().method() === "PUT"),
    s2.getByTestId("settings-form-submit").click(),
  ]);
  await page.reload();
  await expect(page.getByTestId("picked-statesServed")).toHaveText("None chosen");
  // Put Georgia and the 30 days back for the other tests.
  await page
    .getByTestId("settings-form")
    .getByLabel(/^Add to: States we serve/)
    .selectOption("GA");
  await page
    .getByTestId("settings-form")
    .getByLabel("Assessments due before authorization ends (days)")
    .fill("30");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/settings") && r.request().method() === "PUT"),
    page.getByTestId("settings-form").getByTestId("settings-form-submit").click(),
  ]);
  await page.reload();
  await expect(page.getByTestId("picked-statesServed")).toHaveText(/Georgia \(GA\)/);
  await expect(
    page.getByTestId("settings-form").getByLabel("Assessments due before authorization ends (days)"),
  ).toHaveValue("30");
  await page.goto("/settings");

  // A new member is invited by link: the BCBA never chooses (or learns) their password.
  await page.getByTestId("add-member").click();
  const m = page.getByTestId("member-form");
  await m.getByLabel("Name").fill("Echo Newhire");
  await m.getByLabel("Email").fill("echo.newhire@sample-practice.test");
  await m.getByLabel("Role").selectOption("RBT");
  await expect(m.getByLabel(/password/i)).toHaveCount(0);
  await m.getByTestId("member-form-submit").click();
  // This site sends no email, so the link is shown once, with the production note.
  const dialog = page.getByTestId("invite-dialog");
  await expect(dialog).toContainText("This site sends no email");
  await expect(dialog).toContainText("In production the link is emailed");
  await expect(dialog.getByRole("button", { name: "Copy invite link" })).toBeVisible();
  const inviteLink = await dialog.getByTestId("link-value").inputValue();
  expect(inviteLink).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  // Where the clipboard is unavailable (a plain-http site), the admin is told and the link selected.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });
  });
  await dialog.getByRole("button", { name: "Copy invite link" }).click();
  await expect(dialog.getByTestId("copy-failed")).toContainText("Couldn't copy");
  await expect(dialog.getByTestId("link-value")).toBeFocused();
  await dialog.getByRole("button", { name: "Close" }).click();
  const invited = page.locator('[data-invite="echo.newhire@sample-practice.test"]');
  await expect(invited).toContainText("invited");

  // The new person opens it in their own browser: password, then authenticator, then signed in.
  const theirs = await browser.newContext();
  const newbie = await theirs.newPage();
  await newbie.goto(inviteLink);
  await expect(newbie.getByRole("heading", { name: /^Join / })).toBeVisible();
  await newbie.fill("#newPassword", "echo-own-password-1");
  await newbie.fill("#confirmPassword", "echo-own-password-1");
  await newbie.getByRole("button", { name: "Save password" }).click();
  const secret = (await newbie.getByTestId("mfa-secret").innerText()).replace(/\s/g, "");
  await newbie.fill("#code", authenticator.generate(secret));
  await newbie.click("button:has-text('Verify')");
  await expect(newbie.getByRole("heading", { name: "Caseload" })).toBeVisible();
  // The link worked once.
  await newbie.goto(inviteLink);
  await expect(newbie.getByTestId("link-invalid")).toContainText("This link is not valid");
  await theirs.close();

  await page.reload();
  await expect(page.getByTestId("team")).toContainText("echo.newhire@sample-practice.test");
  await expect(invited).toHaveCount(0);

  // Roles change through one dropdown per person, not a row of buttons.
  const row = page.locator('[data-member="echo.newhire@sample-practice.test"]');
  await expect(row.getByRole("button", { name: /^Make / })).toHaveCount(0);
  page.once("dialog", (d) => void d.accept());
  await row.getByLabel("Role for Echo Newhire").selectOption("BCaBA");
  await expect(row.getByLabel("Role for Echo Newhire")).toHaveValue("BCaBA");
  await page.reload();
  await expect(row.getByLabel("Role for Echo Newhire")).toHaveValue("BCaBA");
  // Parent accounts are never offered a staff role.
  await expect(page.locator('[data-member="parent@sample-practice.test"] select')).toHaveCount(0);

  // Lost phone: the BCBA resets their sign-in from the member's ⋯ menu, confirming with their own code.
  await row.getByRole("button", { name: "Actions for Echo Newhire" }).click();
  await row.getByRole("menuitem", { name: "Reset sign-in…" }).click();
  const reset = page.getByRole("dialog", { name: "Reset sign-in: Echo Newhire" });
  await clearTotpReplay("bcba@sample-practice.test");
  await reset.getByLabel(/Your own authenticator code/).fill("000000");
  await reset.getByRole("button", { name: "Reset sign-in" }).click();
  await expect(reset.getByRole("alert")).toContainText("That code didn't match");
  await clearTotpReplay("bcba@sample-practice.test");
  await reset.getByLabel(/Your own authenticator code/).fill(authenticator.generate(BCBA_SECRET));
  await reset.getByRole("button", { name: "Reset sign-in" }).click();
  await expect(reset.getByTestId("link-value")).toHaveValue(/\/recover\/[A-Za-z0-9_-]{43}$/);
  await reset.getByRole("button", { name: "Done" }).click();
  await expect(row).toContainText("reset: link sent");

  // Removal opens a dialog listing their clients to hand over (none here); no reason is asked.
  await row.getByRole("button", { name: "Actions for Echo Newhire" }).click();
  await row.getByRole("menuitem", { name: "Remove from practice…" }).click();
  await expect(page.getByTestId("remove-member")).toContainText("aren't on any client's care team");
  await page.getByTestId("remove-member-confirm").click();
  await expect(page.getByTestId("team")).not.toContainText("echo.newhire@sample-practice.test");
});

test("a BCBA removes a goal added by mistake and discontinues a goal with data, from the goal's one menu", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const client = await api(page, "POST", "/api/clients", {
    firstName: "Echo",
    lastName: "Testchild",
    dob: "2021-03-04",
    serviceAddress: { line1: "5 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
    guardians: [{ name: "Sam Testchild", relationship: "father", legalCustody: true, canSign: true }],
    fictional: true,
  });
  await page.goto(`/clients/${client.id}/goals`);
  await page.getByText(/Browse 18 domains/).click();
  const library = page.getByRole("button", { name: "Add", exact: true });
  await library.nth(0).click();
  await expect(page.getByTestId("goal-menu-1")).toBeVisible();
  await library.nth(1).click();
  await expect(page.getByTestId("goal-menu-2")).toBeVisible();

  // One menu per goal card; no loose Edit button.
  await expect(page.getByRole("button", { name: "Edit goal" })).toHaveCount(0);

  // Goals are named, never numbered.
  await expect(page.locator('div.panel[id^="goal-"] h2').first()).not.toContainText(/Goal \d/);
  // The first goal gets data, so it can only be discontinued.
  const box = page.getByTestId("goal-data-1");
  await box.locator("summary").click();
  const form = page.getByTestId("data-form-1");
  await form.getByLabel("Date").fill("2026-10-20");
  await form.getByLabel(/Percent correct|Count per session|Minutes/).fill("40");
  await form.getByTestId("data-form-1-submit").click();
  await expect(box).toContainText("2026-10-20");
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await expect(page.getByRole("menuitem", { name: "Remove", exact: true })).toHaveCount(0);
  // "Remove…" says why it can't be removed instead of deleting.
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  const why = page.getByRole("dialog", { name: /can't be removed$/ });
  await expect(why).toContainText("This goal has data, so it can't be removed. Discontinue it instead.");
  await why.getByRole("button", { name: "OK" }).click();
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Discontinue…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Discontinue / });
  await dialog.getByLabel(/^Reason/).fill("Family asked to focus on other goals.");
  await dialog.getByLabel("Date discontinued").fill("2026-10-21");
  await dialog.getByRole("button", { name: "Discontinue goal" }).click();
  await expect(page.getByTestId("discontinued-1")).toContainText("discontinued 2026-10-21");
  await expect(page.getByTestId("discontinued-reason-1")).toContainText(
    "Family asked to focus on other goals.",
  );
  // The data stays.
  await expect(page.getByTestId("goal-data-1")).toContainText("1 points");

  // The second goal was added by mistake: Remove, after a confirm.
  page.once("dialog", (d) => {
    expect(d.message()).toBe("Remove this goal? It was added by mistake and has no data.");
    void d.accept();
  });
  await page
    .getByTestId("goal-menu-2")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
  await expect(page.getByTestId("goal-menu-2")).toHaveCount(0);

  // Resume puts the first goal back in progress.
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Resume" }).click();
  await page
    .getByRole("dialog", { name: /^Resume .*\?$/ })
    .getByRole("button", { name: "Resume goal" })
    .click();
  await expect(page.getByTestId("discontinued-1")).toHaveCount(0);
});

test("a goal saves as it is typed, and Discontinue keeps what was just typed", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  const client = await api(page, "POST", "/api/clients", {
    firstName: "Foxtrot",
    lastName: "Testchild",
    dob: "2021-05-06",
    serviceAddress: { line1: "6 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
    guardians: [{ name: "Lee Testchild", relationship: "mother", legalCustody: true, canSign: true }],
    fictional: true,
  });
  await page.goto(`/clients/${client.id}/goals`);
  await page.getByText(/Browse 18 domains/).click();
  await page.getByRole("button", { name: "Add", exact: true }).nth(0).click();
  await expect(page.getByTestId("goal-menu-1")).toBeVisible();
  const menu = page.getByTestId("goal-menu-1").getByRole("button", { name: /^Actions for / });

  // The goal's own text, in its dialog: no Save button; "Saved" once typing stops.
  await menu.click();
  await page.getByRole("menuitem", { name: "Edit goal" }).click();
  const dialog = page.getByRole("dialog", { name: /^Edit / });
  await expect(dialog.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  const objective = dialog.getByLabel(/^Objective/);
  await objective.fill("[Client] will request a break by signing in a calm voice.");
  await expect(dialog.getByRole("status")).toHaveText("Saved");
  // An empty objective is never sent: the problem shows instead, and the saved text stays.
  await objective.fill("   ");
  await expect(dialog.getByTestId("problem-objective")).toHaveText("Write the objective");
  await objective.fill("[Client] will request a break by signing in a calm voice.");
  await expect(dialog.getByTestId("problem-objective")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(page.locator('div.panel[id^="goal-"]').first()).toContainText(
    "will request a break by signing in a calm voice.",
  );
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Edit goal" }).click();
  await expect(page.getByRole("dialog", { name: /^Edit / }).getByLabel(/^Objective/)).toHaveValue(
    "[Client] will request a break by signing in a calm voice.",
  );
  await page
    .getByRole("dialog", { name: /^Edit / })
    .getByRole("button", { name: "Done" })
    .click();

  // The goal record: no "Save goal record" button either.
  await expect(page.getByTestId("save-goal-record-1")).toHaveCount(0);
  const barriers = page.getByTestId("goal-barriers-1");
  await barriers.fill("Schedule changed; sessions moved to the clinic.");
  await expect(page.getByTestId("goal-record-status-1")).toHaveText("Saved");
  await page.reload();
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue(
    "Schedule changed; sessions moved to the clinic.",
  );

  // Typed, then Discontinue at once (before the autosave delay): the text is saved first and stays.
  await page.getByTestId("goal-barriers-1").fill("Typed just before discontinuing.");
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Discontinue…" }).click();
  const discontinue = page.getByRole("dialog", { name: /^Discontinue / });
  await discontinue.getByLabel(/^Reason/).fill("Family asked to pause this goal.");
  await discontinue.getByRole("button", { name: "Discontinue goal" }).click();
  await expect(page.getByTestId("discontinued-1")).toBeVisible();
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed just before discontinuing.");
  await page.reload();
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed just before discontinuing.");

  // Resume keeps it too.
  await page.getByTestId("goal-barriers-1").fill("Typed just before resuming.");
  await page
    .getByTestId("goal-menu-1")
    .getByRole("button", { name: /^Actions for / })
    .click();
  await page.getByRole("menuitem", { name: "Resume" }).click();
  await page
    .getByRole("dialog", { name: /^Resume / })
    .getByRole("button", { name: "Resume goal" })
    .click();
  await expect(page.getByTestId("discontinued-1")).toHaveCount(0);
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed just before resuming.");
  await page.reload();
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed just before resuming.");
});

test("a change made in another tab never wipes what is typed: the BCBA chooses which version to keep", async ({
  page,
  context,
}) => {
  await login(page, "bcba@sample-practice.test");
  const client = await api(page, "POST", "/api/clients", {
    firstName: "Hotel",
    lastName: "Testchild",
    dob: "2021-05-06",
    serviceAddress: { line1: "7 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
    guardians: [{ name: "Lee Testchild", relationship: "mother", legalCustody: true, canSign: true }],
    fictional: true,
  });
  await page.goto(`/clients/${client.id}/goals`);
  await page.getByText(/Browse 18 domains/).click();
  await page.getByRole("button", { name: "Add", exact: true }).nth(0).click();
  await expect(page.getByTestId("goal-barriers-1")).toBeVisible();
  // A second tab, opened now, saves its barriers first.
  const other = await context.newPage();
  await other.goto(`/clients/${client.id}/goals`);
  await other.getByTestId("goal-barriers-1").fill("From the other tab.");
  await expect(other.getByTestId("goal-record-status-1")).toHaveText("Saved");
  // This tab still has the old copy; what is typed here is kept, beside the other version.
  await page.getByTestId("goal-barriers-1").fill("Typed in this tab.");
  const conflict = page.getByTestId("conflict-barriers");
  await expect(conflict).toContainText("From the other tab.");
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed in this tab.");
  await expect(page.getByTestId("goal-record-status-1")).toContainText("choose which version to keep");
  // A change to another field of the goal is not a conflict.
  await page.getByLabel("Settings (comma separated)").fill("home, clinic");
  await conflict.getByRole("button", { name: "Keep mine" }).click();
  await expect(conflict).toHaveCount(0);
  await expect(page.getByTestId("goal-record-status-1")).toHaveText("Saved");
  await page.reload();
  await expect(page.getByTestId("goal-barriers-1")).toHaveValue("Typed in this tab.");
  await expect(page.getByLabel("Settings (comma separated)")).toHaveValue("home, clinic");
  await other.close();
});

test("sessions are browsed one month at a time, and a new session opens its own month", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  const id = await openClient(page, "Bravo Testchild");
  await page.goto(`/clients/${id}/records`);
  const panel = page.getByTestId("records-sessions");
  const month = panel.getByLabel("Month", { exact: true });
  // The newest month with sessions is shown first; every listed month has a session count.
  const options = await month.locator("option").allTextContents();
  expect(options.length).toBeGreaterThan(1);
  for (const o of options) expect(o).toMatch(/^[A-Z][a-z]+ \d{4} \(\d+ sessions?\)$/);
  const newest = await month.inputValue();
  await expect(page.getByTestId("session-month-summary")).toContainText(/sessions?, \d+ units/);
  const rowsIn = async (m: string) => {
    const dates = await panel.locator("tbody tr td:first-child").allTextContents();
    expect(dates.length).toBeGreaterThan(0);
    for (const d of dates) expect(d.startsWith(m)).toBe(true);
  };
  await rowsIn(newest);

  // Previous month: the dropdown and the rows follow.
  await panel.getByRole("button", { name: "Previous month with sessions" }).click();
  await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
  const prev = await month.inputValue();
  expect(prev < newest).toBe(true);
  await rowsIn(prev);
  // Picking a month from the dropdown.
  await month.selectOption(newest);
  await expect(month).toHaveValue(newest);
  await rowsIn(newest);

  // A session added for an older month opens that month.
  await page.getByTestId("add-session").click();
  const se = page.getByTestId("session-form");
  await se.getByLabel("CPT code").selectOption("97153");
  await se.getByLabel("Date").fill(`${prev}-03`);
  await se.getByLabel("Units (15 min)").fill("4");
  await se.getByLabel("Staff code").fill("RBT-M");
  await se.getByTestId("session-form-submit").click();
  await expect(month).toHaveValue(prev);
  await expect(panel).toContainText("RBT-M");
});
