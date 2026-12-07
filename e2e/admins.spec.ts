import { expect, test, type Browser, type Page } from "@playwright/test";
import { authenticator } from "otplib";
import { buildDataset } from "../seed/synthetic/dataset";
import { membershipIdOf } from "./db";
import { api, login, openClient } from "./helpers";

const sample = buildDataset("2000-01-01").orgs[0]!;

async function memberMenu(page: Page, email: string, name: string, item: string) {
  const row = page.locator(`[data-member="${email}"]`);
  await row.getByRole("button", { name: `Actions for ${name}` }).click();
  await row.getByRole("menuitem", { name: item }).click();
}

/** Invites a new member from Settings (resending the invite once), and joins as them in their own browser. */
async function inviteAndJoin(page: Page, browser: Browser, name: string, email: string) {
  await page.goto("/settings");
  await page.getByTestId("add-member").click();
  const m = page.getByTestId("member-form");
  await m.getByLabel("Name").fill(name);
  await m.getByLabel("Email").fill(email);
  await m.getByLabel("Role").selectOption("RBT");
  await m.getByTestId("member-form-submit").click();
  await page.getByTestId("invite-dialog").getByRole("button", { name: "Close" }).click();
  // Resend: the new one-time link stays on screen (the row it replaces refreshes only on close).
  const invited = page.locator(`[data-invite="${email}"]`);
  await invited.getByRole("button", { name: `Actions for invite for ${name}` }).click();
  await invited.getByRole("menuitem", { name: "Resend invite…" }).click();
  const resend = page.getByRole("dialog", { name: `Resend invite: ${name}` });
  await resend.getByRole("button", { name: "Send new link" }).click();
  const link = await resend.getByTestId("link-value").inputValue();
  expect(link).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/);
  await page.waitForTimeout(500);
  await expect(resend.getByTestId("link-value")).toHaveValue(link);
  await resend.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(`[data-invite="${email}"]`)).toContainText("invited");

  const ctx = await browser.newContext();
  const theirs = await ctx.newPage();
  await theirs.goto(link);
  await theirs.fill("#newPassword", "foxtrot-own-password-1");
  await theirs.fill("#confirmPassword", "foxtrot-own-password-1");
  await theirs.getByRole("button", { name: "Save password" }).click();
  const secret = (await theirs.getByTestId("mfa-secret").innerText()).replace(/\s/g, "");
  await theirs.fill("#code", authenticator.generate(secret));
  await theirs.click("button:has-text('Verify')");
  await expect(theirs.getByRole("heading", { name: "Caseload" })).toBeVisible();
  return theirs;
}

test("an admin views the app as an RBT: only the RBT's clients, a banner, and nothing can be saved", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  await page.goto("/settings");
  await memberMenu(page, "rbt@sample-practice.test", "Riley Sample, RBT", "View as…");
  await page.getByTestId("view-as-start").click();
  const banner = page.getByTestId("view-as-banner");
  await expect(banner).toContainText("Viewing as Riley Sample, RBT (RBT) — read only");
  // The RBT's menus: no Settings, no Audit log.
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await page.goto("/clients");
  const table = page.getByTestId("clients-table");
  await expect(table.getByRole("link", { name: "Alpha Testchild" })).toBeVisible();
  await expect(table.getByRole("link", { name: "Charlie Testchild" })).toBeVisible();
  await expect(table.getByRole("link", { name: "Bravo Testchild" })).toHaveCount(0);
  await expect(banner).toBeVisible();

  // The RBT's own data-entry form is there, but saving is refused by the server.
  await page.getByRole("link", { name: "Alpha Testchild" }).click();
  await page.getByRole("link", { name: "Goals" }).click();
  const box = page.getByTestId("goal-data-1");
  await box.locator("summary").click();
  const form = page.getByTestId("data-form-1");
  await form.getByLabel("Date").fill(new Date().toISOString().slice(0, 10));
  await form.getByLabel(/Percent correct|Count per session|Minutes/).fill("55");
  await form.getByTestId("data-form-1-submit").click();
  await expect(form.getByRole("alert")).toContainText("read only");
  // Any change through the API is refused too, and a page the RBT can't open stays closed.
  const res = await page.request.put("/api/settings", { data: { name: "Changed" } });
  expect(res.status()).toBe(403);
  expect((await res.json()).error).toMatch(/viewing as Riley Sample, RBT.*read only/i);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Practice settings" })).toHaveCount(0);

  // Exit: back to the admin's own view.
  await page.getByTestId("view-as-exit").click();
  await expect(page.getByRole("heading", { name: "Practice settings" })).toBeVisible();
  await expect(page.getByTestId("view-as-banner")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toBeVisible();
  // The view is in the audit log under the admin's own name.
  await page.goto("/audit");
  await expect(page.locator("body")).toContainText("View as: start");
});

test("removing a member reassigns their clients; a client left for later needs a care team", async ({
  page,
  browser,
}) => {
  await login(page, "bcba@sample-practice.test");
  const mk = (first: string) =>
    api(page, "POST", "/api/clients", {
      firstName: first,
      lastName: "Testchild",
      dob: "2021-05-06",
      serviceAddress: { line1: "9 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
      guardians: [{ name: "Lee Testchild", relationship: "mother", legalCustody: true, canSign: true }],
      fictional: true,
    }) as Promise<{ id: string }>;
  const hotel = await mk("Hotel");
  const india = await mk("India");
  // New clients have no care team: the admin sees the alert on the caseload.
  await page.goto("/");
  const alertFor = (name: string) =>
    page.locator(".panel", { hasText: "Alerts" }).locator("div", { has: page.getByRole("link", { name }) });
  await expect(alertFor("India Testchild").getByTestId("needs-care-team")).toBeVisible();

  const email = "foxtrot.leaving@sample-practice.test";
  const theirs = await inviteAndJoin(page, browser, "Foxtrot Leaving", email);
  const foxtrot = await membershipIdOf(email, sample.id);
  await api(page, "POST", `/api/clients/${hotel.id}/care-team`, {
    membershipId: foxtrot,
    caseRole: "direct",
  });
  await api(page, "POST", `/api/clients/${india.id}/care-team`, { membershipId: foxtrot });
  await page.goto("/");
  await expect(alertFor("India Testchild").getByTestId("needs-care-team")).toHaveCount(0);

  await page.goto("/settings");
  await memberMenu(page, email, "Foxtrot Leaving", "Remove from practice…");
  const dialog = page.getByTestId("remove-member");
  await expect(dialog.getByTestId("reassign-row")).toHaveCount(2);
  await dialog
    .getByLabel("Who takes over Hotel Testchild")
    .selectOption({ label: "Casey Sample (Authorization coordinator)" });
  await expect(dialog.getByLabel("Who takes over India Testchild")).toHaveValue("");
  await dialog.getByTestId("remove-member-confirm").click();
  await expect(page.getByTestId("team")).not.toContainText(email);

  // Signed out at once.
  await theirs.reload();
  await expect(theirs).toHaveURL(/\/login/);
  // Hotel's care team now has the coordinator; India waits for someone.
  await openClient(page, "Hotel Testchild");
  const team = page.getByTestId("care-team");
  await expect(team).toContainText("Casey Sample");
  await expect(team).not.toContainText("Foxtrot Leaving");
  await page.goto("/");
  await expect(alertFor("India Testchild").getByTestId("needs-care-team")).toBeVisible();
  await expect(alertFor("Hotel Testchild").getByTestId("needs-care-team")).toHaveCount(0);
});

test("a Solo practice shows Upgrade instead of invite, and no care team", async ({ page }) => {
  await login(page, "solo@solo-practice.test");
  await page.goto("/settings");
  await expect(page.getByTestId("practice-plan")).toHaveText("Solo plan");
  await expect(page.getByTestId("upgrade-prompt")).toContainText("Upgrade to Organization");
  await expect(page.getByTestId("upgrade-plan")).toBeVisible();
  await expect(page.getByTestId("add-member")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
  // The server refuses an invite too, with a plain message.
  const res = await page.request.post("/api/settings/members", {
    data: { email: "helper@solo-practice.test", name: "Helper", role: "RBT" },
  });
  expect(res.status()).toBe(409);
  expect((await res.json()).error).toMatch(/Solo plan/);
  await openClient(page, "Echo Solotest");
  await expect(page.getByTestId("care-team")).toHaveCount(0);
});
