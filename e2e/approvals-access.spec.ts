import { expect, test } from "@playwright/test";
import { buildDataset } from "../seed/synthetic/dataset";
import { e2eDb } from "./db";
import { api, login, openClient } from "./helpers";

const sample = buildDataset("2000-01-01").orgs[0]!;
const idOf = (key: string) => sample.clients.find((c) => c.key === key)!.id;

test("an approved section keeps its values; a later session shows the drift, blocks export, and re-approval clears it", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const clientId = await openClient(page, "Bravo Testchild");
  const { planId } = await api(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  await api(page, "PUT", `/api/plans/${planId}/sections/client_information`, {
    content: "[Client] attended {{caregiver.97156.sessions}} of caregiver training this period.",
  });

  // Approve the one section in the UI.
  await page.goto(`/plans/${planId}`);
  const section = page.getByTestId("section-client_information");
  const before = (await section.locator('a.sourced[data-key="caregiver.97156.sessions"]').innerText()).trim();
  const rows = section.locator("tr").filter({ has: page.locator("input[type=radio]") });
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i);
    if (!(await row.locator("input[type=radio]:checked").count())) {
      await row.getByLabel("Addressed").check();
      await expect(row.locator("input[type=radio]:checked")).toHaveCount(1);
    }
  }
  await section.getByTestId("approve-client_information").click();
  await expect(section.getByTestId("state-client_information")).toHaveText("approved");
  await expect(section.getByTestId("drift-client_information")).toHaveCount(0);

  // A caregiver-training session is recorded afterwards: the live count changes.
  // (Set-up read over the owner connection, which row-level security still scopes to one practice.)
  const auth = await e2eDb().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.current_org', ${sample.id}, true), set_config('app.current_role', 'SYSTEM', true)`;
    return tx.authorization.findFirstOrThrow({ where: { clientId }, orderBy: { endDate: "desc" } });
  });
  const today = new Date().toISOString().slice(0, 10);
  const end = auth.endDate.toISOString().slice(0, 10);
  const last = end < today ? end : today;
  const date = new Date(Date.parse(`${last}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const added = await api(page, "POST", `/api/clients/${clientId}/sessions`, {
    authorizationId: auth.id,
    cptCode: "97156",
    date,
    startMinute: 1110,
    units: 4,
    providerRole: "BCBA",
    providerId: "BCBA-1",
    inPerson: true,
  });

  // The approved text still shows what was approved; the section says what changed.
  await page.reload();
  await expect(section.locator('a.sourced[data-key="caregiver.97156.sessions"]')).toHaveText(before);
  const drift = section.getByTestId("drift-client_information");
  await expect(drift).toContainText("Values changed since approval");
  await expect(drift.locator(".old-value")).toHaveText(before);
  await expect(page.getByTestId("plan-drift")).toBeVisible();

  // The packet page shows it too, and export is blocked.
  await page.goto(`/plans/${planId}/packet`);
  await expect(page.getByTestId("packet-drift-client_information")).toContainText(before);
  await expect(page.getByTestId("export-blocked")).toContainText(
    "values changed since approval in 1 section",
  );
  await expect(page.getByTestId("export-pdf")).toBeDisabled();
  expect((await page.request.post(`/api/plans/${planId}/export`)).status()).toBe(409);

  // The BCBA re-approves with the new values in one action.
  await page.goto(`/plans/${planId}`);
  await section.getByTestId("reapprove-client_information").click();
  await expect(section.getByTestId("drift-client_information")).toHaveCount(0);
  await expect(section.getByTestId("state-client_information")).toHaveText("approved");
  await expect(section.locator('a.sourced[data-key="caregiver.97156.sessions"]')).not.toHaveText(before);
  await expect(page.getByTestId("plan-drift")).toHaveCount(0);

  // Leave Bravo's sessions as seeded for the other specs.
  expect((await page.request.delete(`/api/clients/${clientId}/sessions/${added.id}`)).ok()).toBe(true);
});

test("a BCBA produces a client record export for an inactive client, downloads it, and marks it delivered", async ({
  page,
  browser,
}) => {
  await login(page, "bcba@sample-practice.test");
  const golf = idOf("client4");
  await page.goto(`/clients/${golf}`);
  await expect(page.getByTestId("inactive-banner")).toBeVisible();
  await expect(page.getByTestId("record-requests")).toHaveCount(0);

  await page.getByRole("button", { name: "Actions for client" }).click();
  await page.getByRole("menuitem", { name: "Client record export…" }).click();
  const dialog = page.getByRole("dialog", { name: "Client record export" });
  await dialog.getByLabel("Who asked").fill("Pat Testcase");
  await dialog.getByLabel("Relationship to the client").selectOption("guardian");
  await dialog.getByRole("button", { name: "Produce export" }).click();
  const link = dialog.getByTestId("record-export-download");
  await expect(link).toBeVisible({ timeout: 60_000 });
  const download = page.waitForEvent("download");
  await link.click();
  const file = await (await download).path();
  const { readFileSync } = await import("node:fs");
  const zip = readFileSync(file);
  expect(zip.subarray(0, 4).toString("binary")).toBe("PK\u0003\u0004");
  expect(zip.includes(Buffer.from("manifest.json"))).toBe(true);
  expect(zip.includes(Buffer.from("record.pdf"))).toBe(true);
  await dialog.getByTestId("record-export-done").getByRole("button", { name: "Close" }).click();

  // The request shows its due date until it is marked delivered.
  const panel = page.getByTestId("record-requests");
  await expect(panel.getByTestId("record-request-due")).toContainText(/due in \d+ days/);
  await panel.getByRole("button", { name: "Actions for record request" }).click();
  await page.getByRole("menuitem", { name: "Mark delivered…" }).click();
  const delivered = page.getByRole("dialog", { name: "Mark the record request delivered" });
  await delivered.getByLabel("How").selectOption("portal");
  await delivered.getByRole("button", { name: "Mark delivered" }).click();
  await expect(panel.getByTestId("record-request-due")).toHaveCount(0);
  await expect(panel).toContainText("delivered");

  // The coordinator has no such menu item, and the API refuses (403).
  const other = await browser.newPage();
  await login(other, "coordinator@sample-practice.test");
  await other.goto(`/clients/${golf}`);
  await expect(other.getByTestId("record-requests")).toHaveCount(0);
  expect((await other.request.post(`/api/clients/${golf}/record-exports`, { data: {} })).status()).toBe(403);
  await other.close();

  // At phone width the panel and its menu still fit.
  await page.setViewportSize({ width: 640, height: 900 });
  await page.reload();
  await expect(panel).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
