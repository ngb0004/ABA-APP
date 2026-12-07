import { expect, test } from "@playwright/test";
import { api, login, openClient } from "./helpers";

test("a section's info icon explains what it needs, and a BCBA can start it from the template", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const clientId = await openClient(page, "Bravo Testchild");
  const { planId } = await api(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  await page.goto(`/plans/${planId}`);

  const key = "coordination_of_care";
  const section = page.getByTestId(`section-${key}`);
  await expect(section.getByText("No content yet.")).toBeVisible();

  // The info icon opens a panel with the purpose, the information needed, and the template.
  const info = section.getByRole("button", { name: /What goes in this section/ });
  await expect(info).toHaveAttribute("aria-expanded", "false");
  await info.focus();
  await page.keyboard.press("Enter");
  await expect(info).toHaveAttribute("aria-expanded", "true");
  const panel = section.getByTestId(`info-panel-${key}`);
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Information needed");
  // The checklist is the section's own required items.
  const required = (await section.locator("table tr td:first-child").allTextContents()).map((t) =>
    t.replace(/\s*\(from intake\)$/, "").trim(),
  );
  expect(required.length).toBeGreaterThan(0);
  const listed = (await panel.getByTestId(`info-items-${key}`).locator("li").allTextContents()).map((t) =>
    t.trim(),
  );
  expect(listed).toEqual(required);
  await expect(panel).toContainText("Template");

  // The editor no longer lists every sourced value; an empty section can start from the template.
  await section.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(section.getByText(/Available sourced values/)).toHaveCount(0);
  const editor = section.getByTestId(`editor-${key}`);
  await expect(editor).toHaveValue("");
  await section.getByTestId(`template-${key}`).click();
  await expect(editor).toHaveValue(/^Providers\n\[/);
  await section.getByTestId(`save-${key}`).click();
  await expect(editor).toHaveCount(0);
  await expect(section.locator(".section-body")).toContainText("Providers");
  await expect(section.locator(".section-body")).toContainText("Release");

  // Saved: still there after a reload, and approval waits until every prompt is filled in.
  await page.reload();
  await expect(section.locator(".section-body")).toContainText("Providers");
  await expect(section.getByTestId(`state-${key}`)).toHaveText("edited");
});

test("BCBA-only sections carry the template, and a viewer without edit rights cannot start from it", async ({
  page,
  browser,
}) => {
  const bcba = await browser.newPage();
  await login(bcba, "bcba@sample-practice.test");
  const clientId = await openClient(bcba, "Bravo Testchild");
  const { planId } = await api(bcba, "POST", `/api/clients/${clientId}/plans`, { type: "initial" });
  await bcba.goto(`/plans/${planId}`);
  const mine = bcba.getByTestId("section-signatures_attestation");
  await mine.getByRole("button", { name: /What goes in this section/ }).click();
  const myPanel = mine.getByTestId("info-panel-signatures_attestation");
  await expect(myPanel).toContainText("You write this section.");
  await expect(myPanel.getByTestId("info-template-signatures_attestation")).toBeVisible();
  // Start from template in the panel opens the editor with the skeleton.
  await myPanel.getByTestId("info-template-signatures_attestation").click();
  await expect(mine.getByTestId("editor-signatures_attestation")).toHaveValue(/^Provider\n\[/);
  await bcba.close();

  // The authorization coordinator can read the plan: the info panel, but no template button.
  await login(page, "coordinator@sample-practice.test");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/plans/${planId}`);
  const section = page.getByTestId("section-signatures_attestation");
  await section.getByRole("button", { name: /What goes in this section/ }).click();
  const panel = section.getByTestId("info-panel-signatures_attestation");
  await expect(panel).toContainText("Information needed");
  await expect(panel.getByTestId("info-template-signatures_attestation")).toHaveCount(0);
  await expect(section.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  // At phone width the panel fits without sideways scrolling.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the info panel keeps keyboard focus in place and keeps the heading's name to the title", async ({
  page,
}) => {
  await login(page, "bcba@sample-practice.test");
  const clientId = await openClient(page, "Bravo Testchild");
  const { planId } = await api(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  await page.goto(`/plans/${planId}`);

  const key = "generalization_maintenance";
  const section = page.getByTestId(`section-${key}`);
  // The info button is beside the heading, not inside it.
  const heading = section.getByRole("heading", { level: 2 });
  await expect(heading).not.toContainText("What goes in this section");
  expect(await heading.locator("button").count()).toBe(0);

  const info = section.getByTestId(`info-${key}`);
  await expect(info).toHaveAttribute("title", "What goes in this section");
  const panel = section.getByTestId(`info-panel-${key}`);
  // The region is named after its section.
  await info.click();
  await expect(page.getByRole("region", { name: /Generalization/ })).toBeVisible();

  // Close returns focus to the info button.
  await panel.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel).toHaveCount(0);
  await expect(info).toBeFocused();

  // Start from template moves focus into the editor it opens.
  await page.keyboard.press("Enter");
  await panel.getByTestId(`info-template-${key}`).focus();
  await page.keyboard.press("Enter");
  const editor = section.getByTestId(`editor-${key}`);
  await expect(editor).toHaveValue(/^Generalization\n\[/);
  await expect(editor).toBeFocused();
  await expect(panel).toHaveCount(0);

  // With text in the editor, cancelling the replace prompt leaves the text and the panel as they were.
  await editor.fill("My own words.");
  await info.click();
  page.once("dialog", (d) => void d.dismiss());
  await panel.getByTestId(`info-template-${key}`).click();
  await expect(editor).toHaveValue("My own words.");
  await expect(panel).toBeVisible();
});
