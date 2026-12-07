import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { login } from "./helpers";

const fill = (form: Locator, label: string, value: string) =>
  form.getByLabel(label, { exact: true }).fill(value);

/** A new fictional client through the form; returns its id. */
async function newClient(page: Page, lastName: string, opts: { guardian?: boolean } = {}) {
  await page.goto("/clients/new");
  const f = page.getByTestId("new-client-form");
  await fill(f, "First name", "Echo");
  await fill(f, "Last name", lastName);
  await fill(f, "Date of birth", "2021-05-06");
  await fill(f, "Service address", "5 Fiction Way");
  await fill(f, "City", "Example City");
  await fill(f, "ZIP", "30000");
  if (opts.guardian) {
    await f.getByRole("button", { name: "Add guardian" }).click();
    await f.getByLabel("Name", { exact: true }).fill("Pat Fixcheck");
    await f.getByLabel("Relationship", { exact: true }).fill("mother");
    await f.getByLabel("Legal custody", { exact: true }).check();
    // Ticking "May sign" shows at once what it does and what it waits on.
    const maySign = f.getByLabel("May sign", { exact: true });
    await expect(f.getByTestId("help-canSign")).toHaveText(/Tick if this guardian may sign/);
    await maySign.check();
    await expect(f.getByTestId("help-canSign")).toContainText(
      "once the custody arrangement is recorded in the parent intake",
    );
  }
  await f.getByLabel(/This client is fictional/).check();
  await f.getByTestId("new-client-form-submit").click();
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
  return page.url().split("/clients/")[1]!;
}

test("new client form: payor events in words, and 'May sign' shows its state at once", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  await page.goto("/clients/new");
  const f = page.getByTestId("new-client-form");
  await expect(f.getByLabel(/^BCBA transfer \(/)).toBeVisible();
  await expect(f.getByLabel(/^Plan is Aetna Better Health Medicaid/)).toBeVisible();
  await expect(f.getByText("bcba transfer", { exact: true })).toHaveCount(0);
  await expect(f.getByText(/plan is aetna better health medicaid/)).toHaveCount(0);

  const id = await newClient(page, "Signcheck", { guardian: true });
  await page.goto(`/clients/${id}`);
  await expect(page.getByText("Pat Fixcheck, mother (legal custody) · marked may sign")).toBeVisible();
  await expect(page.getByTestId("signers-pending")).toContainText("Marked as may sign: Pat Fixcheck");
});

test("intake: autosave, a cleared answer stays cleared, and a refused Submit keeps the draft", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Intakecheck");
  await page.goto(`/clients/${id}/intake`);
  const inhaler = page.locator('[data-field="inhaler"]');
  await inhaler.getByRole("radio", { name: "Yes" }).check();
  await expect(page.getByTestId("intake-autosave")).toHaveText("All changes saved");
  await page.goto(`/clients/${id}`);
  await expect(page.getByTestId("safety-flag").filter({ hasText: "Inhaler" })).toHaveCount(1);

  // Clear the answer (none / N/A, then untick it): it is cleared on the server too.
  await page.goto(`/clients/${id}/intake`);
  await expect(inhaler.getByRole("radio", { name: "Yes" })).toBeChecked();
  await inhaler.getByLabel("None / not applicable").check();
  await inhaler.getByLabel("None / not applicable").uncheck();
  await expect(page.getByTestId("intake-autosave")).toHaveText("All changes saved");
  await page.goto(`/clients/${id}`);
  await expect(page.getByTestId("safety-flag").filter({ hasText: "Inhaler" })).toHaveCount(0);

  // A Submit refused for missing answers keeps what was typed.
  await page.goto(`/clients/${id}/intake`);
  await page.locator('[data-field="seizures"]').getByRole("radio", { name: "No" }).check();
  await page.getByRole("button", { name: "Submit intake" }).click();
  await expect(page.getByRole("status")).toContainText("Your answers are saved as a draft.");
  await page.reload();
  await expect(page.locator('[data-field="seizures"]').getByRole("radio", { name: "No" })).toBeChecked();
  await expect(inhaler.getByRole("radio", { name: "Yes" })).not.toBeChecked();
});

test("VB-MAPP: a re-import never replaces an administration without a confirmation naming it", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const id = await newClient(page, "Vbmappcheck");
  const upload = async (name: string) => {
    await page.goto(`/clients/${id}/vbmapp`);
    await page
      .getByTestId("vbmapp-upload")
      .locator("input[type=file]")
      .setInputFiles({
        name,
        mimeType: "application/vnd.ms-excel.sheet.macroEnabled.12",
        buffer: readFileSync(`fixtures/vbmapp/${name}`),
      });
    await page.getByTestId("vbmapp-upload").getByRole("button", { name: "Upload" }).click();
    await page.waitForURL(/\/vbmapp\/imports\//);
    await page.getByLabel(/Strip the child/).check();
  };
  await upload("sample_G_level1.xlsm");
  await expect(page.getByTestId("import-conflict")).toHaveCount(0);
  await page.getByTestId("confirm-import").click();
  await page.waitForURL(new RegExp(`/clients/${id}/vbmapp$`));

  await upload("sample_G_two_admins.xlsm");
  const conflict = page.getByTestId("import-conflict");
  await expect(conflict).toHaveCount(1);
  await expect(conflict).toContainText("Administration 1 is already on file (2026-10-31, total 6.5)");
  // Same test date: replacing is offered, but only once the replacement is confirmed by name.
  await expect(conflict.getByLabel("Replace administration 1")).toBeChecked();
  await expect(page.getByTestId("confirm-import")).toBeDisabled();
  await expect(conflict.getByTestId("confirm-replace-1").locator("xpath=..")).toContainText(
    "Administration 1 (2026-10-31, total 6.5) will be replaced by the workbook's administration 1 (2026-10-31, total 6.5).",
  );
  await conflict.getByTestId("confirm-replace-1").check();
  await page.getByTestId("confirm-import").click();
  await page.waitForURL(new RegExp(`/clients/${id}/vbmapp$`));
  await expect(page.locator("#admin-2")).toBeVisible();
});
