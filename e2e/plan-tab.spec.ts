import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { api, login } from "./helpers";

// Screenshots for review (outside the repo; skipped quietly when the folder cannot be made).
const SHOTS = process.env.PLAN_TAB_SHOTS ?? "";
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function newClient(page: Page, firstName: string) {
  const c = await api(page, "POST", "/api/clients", {
    firstName,
    lastName: "Tabchild",
    dob: "2021-07-08",
    serviceAddress: { line1: "5 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
    fictional: true,
  });
  return c.id as string;
}

const tabs = (page: Page) => page.getByTestId("client-tabs");
const currentTab = (page: Page) => tabs(page).locator('[aria-current="page"]');

async function fitsPhone(page: Page, what: string) {
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll, `${what}: page scrolls sideways`).toBeLessThanOrEqual(inner);
  const box = (await tabs(page).boundingBox())!;
  expect(box.x, `${what}: tabs left edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${what}: tabs right edge`).toBeLessThanOrEqual(inner);
}

test("Treatment plan tab: from Records to the plan list, into the plan, and on to Payor requirements", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Hotel");
  const { planId } = await api(page, "POST", `/api/clients/${id}/plans`, { type: "initial" });

  await page.goto(`/clients/${id}/records`);
  await expect(currentTab(page)).toHaveText("Records");
  // Treatment plan sits between Goals and Records, before Payor requirements.
  await expect(tabs(page).getByRole("link")).toHaveText([
    "Overview",
    "Intake",
    "Assessments",
    "Goals",
    "Treatment plan",
    "Records",
    "Payor requirements",
  ]);
  await page.getByTestId("plans-link").click();
  await page.waitForURL(new RegExp(`/clients/${id}/plans$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Treatment plan");
  await expect(currentTab(page)).toHaveText("Treatment plan");
  const current = page.getByTestId("current-plan");
  await expect(current).toContainText("Initial treatment plan");
  await expect(current.getByTestId("plan-progress")).toContainText(/^0 of \d+ sections approved$/);
  await expect(current.getByTestId("plan-packet-state")).toHaveText("not exported");
  await expect(current).toContainText("No authorization on file");
  await expect(current.getByTestId("current-packet")).toHaveAttribute("href", `/plans/${planId}/packet`);
  await shot(page, "plans-tab-1280");

  await current.getByTestId("open-current-plan").click();
  await page.waitForURL(new RegExp(`/plans/${planId}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Initial treatment plan");
  await expect(currentTab(page)).toHaveText("Treatment plan");
  await shot(page, "plan-page-1280");

  await page.getByTestId("requirements-link").click();
  await page.waitForURL(new RegExp(`/clients/${id}/requirements$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payor requirements");
  await expect(currentTab(page)).toHaveText("Payor requirements");

  // The packet page carries the tab bar too, with Treatment plan current.
  await page.goto(`/plans/${planId}/packet`);
  await expect(currentTab(page)).toHaveText("Treatment plan");
  await page.getByTestId("records-link").click();
  await page.waitForURL(new RegExp(`/clients/${id}/records$`));

  // The overview keeps a short summary that links here.
  await page.getByTestId("overview-link").click();
  await expect(page.getByTestId("overview-plan")).toContainText("Initial plan");
  await page.getByTestId("all-plans-link").click();
  await page.waitForURL(new RegExp(`/clients/${id}/plans$`));
});

test("Treatment plan tab: an unsubmitted older plan is listed under Other plans as still open", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Mike");
  const { planId: first } = await api(page, "POST", `/api/clients/${id}/plans`, { type: "initial" });
  const { planId: second } = await api(page, "POST", `/api/clients/${id}/plans`, { type: "reauth" });
  await page.goto(`/clients/${id}/plans`);
  await expect(page.getByTestId("open-current-plan")).toHaveAttribute("href", `/plans/${second}`);
  const other = page.getByTestId("earlier-plans");
  await expect(other.getByRole("heading", { level: 2 })).toHaveText("Other plans");
  const row = other.getByTestId("earlier-plan");
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("link", { name: "Initial plan" })).toHaveAttribute("href", `/plans/${first}`);
  await expect(row.getByTestId("plan-open")).toHaveText("open, not submitted");
});

test("Treatment plan tab: start the first plan from the empty state", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "India");
  await page.goto(`/clients/${id}/plans`);
  const empty = page.getByTestId("plans-empty");
  await expect(empty).toContainText("A treatment plan is");
  await expect(page.getByTestId("current-plan")).toHaveCount(0);
  await empty.getByTestId("new-initial-plan").click();
  await page.waitForURL(/\/plans\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Initial treatment plan");
  await page.getByTestId("plans-link").click();
  await expect(page.getByTestId("current-plan")).toContainText("Initial treatment plan");
  await expect(page.getByTestId("plans-empty")).toHaveCount(0);
});

test("Treatment plan tab: read-only roles see the list without start buttons; RBTs have no tab", async ({
  page,
  browser,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Juliet");
  await api(page, "POST", `/api/clients/${id}/plans`, { type: "initial" });
  // An inactive client's tab is read-only, even for the BCBA.
  const gone = await newClient(page, "Kilo");
  await api(page, "POST", `/api/clients/${gone}/status`, {
    status: "inactive",
    date: new Date().toISOString().slice(0, 10),
    reason: "transferred",
  });
  await page.goto(`/clients/${gone}/plans`);
  await expect(page.getByTestId("inactive-banner")).toBeVisible();
  await expect(page.getByTestId("plans-empty")).toContainText("Reactivate the client to start a plan.");
  await expect(page.getByTestId("new-initial-plan")).toHaveCount(0);

  const coord = await browser.newPage();
  await login(coord, "coordinator@sample-practice.test");
  await coord.goto(`/clients/${id}/plans`);
  await expect(coord.getByTestId("current-plan")).toContainText("Initial treatment plan");
  await expect(coord.getByTestId("current-packet")).toBeVisible();
  await expect(coord.getByTestId("new-initial-plan")).toHaveCount(0);
  await expect(coord.getByTestId("new-reauth-plan")).toHaveCount(0);
  // No Intake tab for the coordinator, and an old intake link lands on the overview with its tab current.
  await expect(coord.getByTestId("intake-link")).toHaveCount(0);
  await coord.goto(`/clients/${id}/intake`);
  await coord.waitForURL(new RegExp(`/clients/${id}$`));
  await expect(currentTab(coord)).toHaveText("Overview");
  await coord.close();

  const rbt = await browser.newPage();
  await login(rbt, "rbt@sample-practice.test");
  await rbt.goto("/clients");
  await rbt.getByRole("link", { name: "Alpha Testchild" }).click();
  await expect(rbt.getByTestId("records-link")).toBeVisible();
  await expect(rbt.getByTestId("plans-link")).toHaveCount(0);
  await rbt.close();
});

test("Treatment plan tab at phone width: tabs scroll inside their bar, the page does not", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Lima");
  const { planId } = await api(page, "POST", `/api/clients/${id}/plans`, { type: "initial" });
  await page.setViewportSize({ width: 390, height: 844 });

  await page.goto(`/clients/${id}/plans`);
  await fitsPhone(page, "plans tab");
  await expect(currentTab(page)).toBeInViewport();
  await shot(page, "plans-tab-390");

  await page.goto(`/plans/${planId}`);
  await fitsPhone(page, "plan page");
  await expect(currentTab(page)).toHaveText("Treatment plan");
  await expect(currentTab(page)).toBeInViewport();
  await shot(page, "plan-page-390");

  await page.goto(`/clients/${id}`);
  await fitsPhone(page, "overview");
  await shot(page, "overview-390");
  // The last tab is reachable on a phone: the bar scrolls it into view.
  await page.getByTestId("requirements-link").click();
  await page.waitForURL(new RegExp(`/clients/${id}/requirements$`));
  await expect(currentTab(page)).toHaveText("Payor requirements");
  await expect(currentTab(page)).toBeInViewport();
  await fitsPhone(page, "requirements");
  await shot(page, "requirements-390");
});
