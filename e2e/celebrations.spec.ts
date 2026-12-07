import { expect, test, type Page } from "@playwright/test";
import { buildDataset } from "../seed/synthetic/dataset";
import { e2eDb } from "./db";
import { api, login, openClient } from "./helpers";

const sample = buildDataset("2000-01-01").orgs[0]!;
const BCBA = "bcba@sample-practice.test";
const SHOTS = process.env.CELEBRATE_SHOTS;

/** A fresh reauth plan whose client_information section is written and ready to approve. */
async function readySection(page: Page) {
  const clientId = await openClient(page, "Bravo Testchild");
  const { planId } = await api(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  await api(page, "PUT", `/api/plans/${planId}/sections/client_information`, {
    content: "[Client] attended {{caregiver.97156.sessions}} of caregiver training this period.",
  });
  await page.goto(`/plans/${planId}`);
  const section = page.getByTestId("section-client_information");
  const rows = section.locator("tr").filter({ has: page.locator("input[type=radio]") });
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    if (!(await row.locator("input[type=radio]:checked").count())) {
      await row.getByLabel("Addressed").check();
      await expect(row.locator("input[type=radio]:checked")).toHaveCount(1);
    }
  }
  return { planId, section };
}

async function setCelebrations(page: Page, on: boolean) {
  await api(page, "PUT", "/api/me/preferences", { showCelebrations: on });
}

// Every test starts with celebrations on (the default).
test.beforeEach(async () => {
  await e2eDb().user.update({ where: { email: BCBA }, data: { showCelebrations: true } });
});

test("approving a section shows an encouraging note with progress, announced politely", async ({ page }) => {
  await login(page, BCBA);
  const { section } = await readySection(page);
  const before = await page.getByText(/^0 of \d+ sections approved$/).innerText();
  const total = Number(before.match(/of (\d+)/)![1]);
  await section.getByTestId("approve-client_information").click();
  // The words (not the buttons) are announced politely, by a live region that was already in the
  // page before the approval (screen readers announce changes, not a region inserted with its words).
  const words = page.getByTestId("celebration-announcer");
  await expect(words).toHaveAttribute("aria-live", "polite");
  await expect(words).toHaveAttribute("aria-atomic", "true");
  await expect(page.getByTestId("celebration").getByRole("status")).toHaveCount(0);
  await expect(words).toContainText("First section approved. Great start!");
  await expect(words).toContainText(`1 of ${total} sections approved`);
  const toast = page.getByTestId("celebration");
  await expect(toast).toBeVisible();
  await expect(page.getByTestId("celebration-message")).toHaveText("First section approved. Great start!");
  await expect(page.getByTestId("celebration-progress")).toHaveText(`1 of ${total} sections approved`);
  // The burst plays (motion allowed) and never takes clicks.
  const burst = page.getByTestId("celebration-burst");
  await expect(burst).toHaveCount(1);
  expect(await burst.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  if (SHOTS) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/section-1280.png` });
  }
  // It can be dismissed, and goes away on its own.
  await page.getByTestId("celebration-dismiss").click();
  await expect(toast).toHaveCount(0);
  // The region stays in the page, emptied.
  await expect(words).toHaveCount(1);
  await expect(words).toHaveText("");
  await expect(section.getByTestId("state-client_information")).toHaveText("approved");
});

test("the live region is in the page before anything is celebrated", async ({ page }) => {
  await login(page, BCBA);
  await readySection(page);
  await expect(page.getByTestId("celebration-announcer")).toHaveCount(1);
  await expect(page.getByTestId("celebration-announcer")).toHaveText("");
});

test("approving the same section again is not a new approval, so it is not celebrated again", async ({
  page,
}) => {
  await login(page, BCBA);
  const { planId } = await readySection(page);
  const first = await api(page, "POST", `/api/plans/${planId}/sections/client_information/approve`);
  expect(first).toMatchObject({ state: "approved", newlyApproved: true });
  expect(first.progress).toBeDefined();
  // A quick second click, or a stale second tab: a 200, but no progress to celebrate.
  const again = await api(page, "POST", `/api/plans/${planId}/sections/client_information/approve`);
  expect(again).toEqual({ state: "approved", newlyApproved: false });
});

test("Escape closes the toast only when focus is in it", async ({ page }) => {
  await login(page, BCBA);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  const toast = page.getByTestId("celebration");
  await expect(toast).toBeVisible();
  // Escape pressed elsewhere (closing a menu or prompt) leaves it up.
  await page.locator("body").press("Escape");
  await expect(toast).toBeVisible();
  await page.getByTestId("celebration-dismiss").focus();
  await page.keyboard.press("Escape");
  await expect(toast).toHaveCount(0);
});

test("turning celebrations off from the toast says so and can be undone", async ({ page }) => {
  await login(page, BCBA);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  await page.getByTestId("celebration-off").click();
  await expect(page.getByTestId("celebration-off-notice")).toHaveText("Celebrations turned off.");
  await expect(page.getByTestId("celebration-announcer")).toHaveText("Celebrations turned off.");
  await expect
    .poll(async () => (await e2eDb().user.findUniqueOrThrow({ where: { email: BCBA } })).showCelebrations)
    .toBe(false);
  await page.getByTestId("celebration-undo").click();
  await expect(page.getByTestId("celebration")).toHaveCount(0);
  await expect(page.getByTestId("celebration-announcer")).toHaveText("Celebrations turned back on.");
  await expect
    .poll(async () => (await e2eDb().user.findUniqueOrThrow({ where: { email: BCBA } })).showCelebrations)
    .toBe(true);
});

test("the toast hides itself after a few seconds", async ({ page }) => {
  await login(page, BCBA);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  await expect(page.getByTestId("celebration")).toBeVisible();
  await expect(page.getByTestId("celebration")).toHaveCount(0, { timeout: 7000 });
});

test("on a phone the note fits the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, BCBA);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  const toast = page.getByTestId("celebration");
  await expect(toast).toBeVisible();
  const box = (await toast.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // At the top of the screen, never over the next section's buttons near the bottom.
  expect(box.y).toBeLessThan(40);
  expect(box.y + box.height).toBeLessThan(844 / 2);
  // Touch-sized targets.
  for (const id of ["celebration-dismiss", "celebration-off"]) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(43.5);
  }
  if (SHOTS) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${SHOTS}/section-390.png` });
  }
});

test("with reduced motion there is only the note, no animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page, BCBA);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  await expect(page.getByTestId("celebration")).toBeVisible();
  await expect(page.getByTestId("celebration-burst")).toHaveCount(0);
});

test("with celebrations turned off in your preferences, approving shows no note", async ({ page }) => {
  await login(page, BCBA);
  await page.getByTestId("your-preferences").click();
  await expect(page.getByRole("heading", { name: "Your preferences" })).toBeVisible();
  const box = page.getByTestId("show-celebrations");
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect(page.getByText("Saved.")).toBeVisible();
  // Saved on the server for this person, so it holds on any device.
  expect((await e2eDb().user.findUniqueOrThrow({ where: { email: BCBA } })).showCelebrations).toBe(false);
  const { section } = await readySection(page);
  await section.getByTestId("approve-client_information").click();
  await expect(section.getByTestId("state-client_information")).toHaveText("approved");
  await expect(page.getByTestId("celebration")).toHaveCount(0);
  await expect(page.getByTestId("celebration-burst")).toHaveCount(0);
  await setCelebrations(page, true);
});

test("the last section gets the big celebration and a way to the packet", async ({ page }) => {
  await login(page, BCBA);
  const { planId, section } = await readySection(page);
  // Set-up only: every other section already done (over the owner connection, scoped by RLS).
  await e2eDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_org', ${sample.id}, true), set_config('app.current_role', 'SYSTEM', true)`;
    await tx.planSection.updateMany({
      where: { planId, key: { not: "client_information" } },
      data: { state: "approved" },
    });
  });
  await page.reload();
  await section.getByTestId("approve-client_information").click();
  await expect(page.getByTestId("celebration-message")).toHaveText(
    "Every section is approved! The plan is ready for the pre-submission audit.",
  );
  await expect(page.getByTestId("celebration")).toHaveAttribute("data-milestone", "last");
  await expect(page.getByTestId("celebration-burst")).toHaveCount(1);
  if (SHOTS) {
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/last-1280.png` });
  }
  await page.getByTestId("celebration-link").click();
  await expect(page).toHaveURL(new RegExp(`/plans/${planId}/packet$`));
});

test("marking the last open section not applicable finishes the plan and is celebrated", async ({ page }) => {
  await login(page, BCBA);
  const { planId } = await readySection(page);
  await e2eDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_org', ${sample.id}, true), set_config('app.current_role', 'SYSTEM', true)`;
    await tx.planSection.updateMany({
      where: { planId, key: { not: "school_plan" } },
      data: { state: "approved" },
    });
  });
  await page.reload();
  page.once("dialog", (d) => d.accept("Home services only"));
  await page.getByTestId("na-button-school_plan").click();
  await expect(page.getByTestId("celebration-message")).toHaveText(
    "Every section is approved! The plan is ready for the pre-submission audit.",
  );
  await expect(page.getByTestId("celebration-link")).toBeVisible();
});

test("marking a section not applicable that is not the last one is not celebrated", async ({ page }) => {
  await login(page, BCBA);
  await readySection(page);
  page.once("dialog", (d) => d.accept("Home services only"));
  await page.getByTestId("na-button-school_plan").click();
  await expect(page.getByTestId("state-school_plan")).toHaveText("not applicable");
  await expect(page.getByTestId("celebration")).toHaveCount(0);
});
