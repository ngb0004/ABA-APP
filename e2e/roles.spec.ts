import { expect, test } from "@playwright/test";
import { login, openClient } from "./helpers";

test("an RBT session gets 403 on approve and sees no plan controls or restricted fields", async ({
  page,
  browser,
}) => {
  // A BCBA creates a plan so there is something to approve.
  const bcba = await browser.newPage();
  await login(bcba, "bcba@sample-practice.test");
  const clientId = await openClient(bcba, "Charlie Testchild");
  const created = await bcba.request.post(`/api/clients/${clientId}/plans`, { data: { type: "reauth" } });
  const { planId } = await created.json();

  await login(page, "rbt@sample-practice.test");
  await openClient(page, "Charlie Testchild");
  await expect(page.getByTestId("new-reauth-plan")).toHaveCount(0);
  const res = await page.request.post(`/api/plans/${planId}/sections/assessment_results/approve`);
  expect(res.status()).toBe(403);
  expect((await page.request.post(`/api/plans/${planId}/sections/assessment_results/draft`)).status()).toBe(
    403,
  );
  await page.goto(`/clients/${clientId}/intake`);
  await expect(page.getByText("restricted: BCBA only")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);
});

test("unauthenticated API calls get 401 and pages redirect to login", async ({ page }) => {
  expect((await page.request.get("/api/plans/00000000-0000-0000-0000-000000000000/export")).status()).toBe(
    401,
  );
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/login$/);
});

test("a wrong TOTP code does not sign in", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#email", "bcba@sample-practice.test");
  await page.fill("#password", "synthetic-demo-only");
  await page.click("button:has-text('Continue')");
  await page.fill("#code", "000000");
  await page.click("button:has-text('Verify')");
  await expect(page.locator(".error[role=alert]")).toHaveText(
    "Email, password, or code is incorrect, or the account is temporarily locked. Try again later.",
  );
  await expect(page).toHaveURL(/\/login$/);
});

test("an RBT sees only assigned clients, and an unassigned client's URL is not found", async ({
  page,
  browser,
}) => {
  const bcba = await browser.newPage();
  await login(bcba, "bcba@sample-practice.test");
  const bravo = await openClient(bcba, "Bravo Testchild");

  await login(page, "rbt@sample-practice.test");
  await page.goto("/clients");
  const table = page.getByTestId("clients-table");
  await expect(table.getByRole("link", { name: "Alpha Testchild" })).toBeVisible();
  await expect(table.getByRole("link", { name: "Charlie Testchild" })).toBeVisible();
  await expect(table.getByRole("link", { name: "Bravo Testchild" })).toHaveCount(0);
  // No payor columns for an RBT.
  await expect(table.getByRole("columnheader", { name: "Payor" })).toHaveCount(0);

  // Typing the unassigned client's address: the normal not-found page, nothing about the client.
  const res = await page.goto(`/clients/${bravo}`);
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByText("Bravo")).toHaveCount(0);
  // Every page of that client, and its API, the same.
  expect((await page.goto(`/clients/${bravo}/goals`))?.status()).toBe(404);
  expect((await page.goto(`/clients/${bravo}/records`))?.status()).toBe(404);
  expect(
    (
      await page.request.post(`/api/clients/${bravo}/attachments`, { data: { kind: "other", title: "x" } })
    ).status(),
  ).not.toBe(200);

  // An assigned client: age instead of the date of birth, no insurance, a read-only care team.
  await openClient(page, "Alpha Testchild");
  await expect(page.getByTestId("client-dob")).not.toContainText("-");
  await expect(page.getByText("Member ID")).toHaveCount(0);
  await expect(page.getByTestId("requirements-link")).toHaveCount(0);
  const team = page.getByTestId("care-team");
  await expect(team).toContainText("Riley Sample, RBT");
  await expect(team.getByTestId("assign-staff")).toHaveCount(0);
  await expect(team.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
  await bcba.close();
});

test("a BCBA assigns and removes care-team staff from the client page, at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 });
  await login(page, "bcba@sample-practice.test");
  await openClient(page, "Alpha Testchild");
  const team = page.getByTestId("care-team");
  await expect(team.getByTestId("care-team-member")).toHaveCount(2);
  await team.getByTestId("assign-staff").selectOption({ label: "Jordan Sample, BCaBA (BCaBA)" });
  const member = team.getByTestId("care-team-member").filter({ hasText: "Jordan Sample, BCaBA" });
  await expect(member).toBeVisible();
  const { scroll, inner } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(inner);
  page.once("dialog", (d) => void d.accept());
  await member.getByRole("button", { name: "Actions for Jordan Sample, BCaBA" }).click();
  await member.getByRole("menuitem", { name: "Remove from care team" }).click();
  await expect(member).toHaveCount(0);
});
