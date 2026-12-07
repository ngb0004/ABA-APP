import { expect, test } from "@playwright/test";
import { login, openClient } from "./helpers";

test("packet checklist items link to where the work is done", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  const clientId = await openClient(page, "Alpha Testchild");
  await page.getByTestId("new-initial-plan").click();
  await page.waitForURL(/\/plans\//);
  const planId = page.url().split("/plans/")[1]!.split(/[?#]/)[0]!;
  const packet = `/plans/${planId}/packet`;

  // The treatment-plan row lands on the first section not yet approved, with focus on it.
  await page.goto(packet);
  const planRow = page.locator("tr", { hasText: "Treatment plan (all sections approved)" });
  const toSection = planRow.getByTestId("checklist-go-plan_sections");
  await expect(toSection).toHaveText(/^Go to section 1\. .+ \(first not approved\)/);
  await toSection.click();
  await expect(page).toHaveURL(new RegExp(`/plans/${planId}#section-[a-z_]+$`));
  const anchor = decodeURIComponent(new URL(page.url()).hash.slice(1));
  const section = page.locator(`[id="${anchor}"]`);
  await expect(section).toBeFocused();
  await expect(section).toBeInViewport();
  await expect(section.getByTestId(`state-${anchor.slice("section-".length)}`)).not.toHaveText("approved");

  // A missing payor form lands on the attachments, with the form open and the kind chosen,
  // and the payor's own document is a separate link that opens in a new tab.
  await page.goto(packet);
  const formRow = page.locator("tr", { hasText: "PA cover sheet (Appendix D): missing" });
  const payorDoc = formRow.getByTestId("checklist-payor-document");
  await expect(payorDoc).toHaveText(/^Payor document: /);
  await expect(payorDoc).toHaveAttribute("target", "_blank");
  await expect(payorDoc).toHaveAttribute("rel", /noopener/);
  await formRow.getByTestId("checklist-go-rule:required_document").click();
  await expect(page).toHaveURL(
    new RegExp(`/clients/${clientId}/records\\?attach=payor_form&title=[^#]+#attachments$`),
  );
  const attachments = page.getByTestId("records-attachments");
  await expect(attachments).toBeFocused();
  await expect(attachments).toBeInViewport();
  const form = page.getByTestId("attachment-form");
  await expect(form.getByLabel("Kind")).toHaveValue("payor_form");
  // The payor's document name is prefilled, so recording it satisfies the row.
  await expect(form.getByLabel("Title")).toHaveValue(/PA cover sheet \(Appendix D\)$/);
  await form.getByTestId("attachment-form-submit").click();
  await expect(
    attachments.locator("td", { hasText: "PA cover sheet (Appendix D) (Payor form)" }),
  ).toBeVisible();
  await page.goto(packet);
  await expect(page.locator("tr", { hasText: "PA cover sheet (Appendix D): missing" })).toHaveCount(0);

  // Ok rows carry no link.
  await page.goto(packet);
  const okRows = page.locator("tr").filter({ has: page.locator(".badge.ok") });
  await expect(okRows.first()).toBeVisible();
  await expect(okRows.locator(".checklist-links")).toHaveCount(0);
});
