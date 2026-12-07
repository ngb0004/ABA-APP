import { expect, test, type Page } from "@playwright/test";
import { api, login, openClient } from "./helpers";

async function newPlan(page: Page) {
  await login(page, "bcba@sample-practice.test");
  const clientId = await openClient(page, "Bravo Testchild");
  const { planId } = await api(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  await page.goto(`/plans/${planId}`);
  return planId as string;
}

test("wide screens: the section column stays in view, lists full titles, jumps, focuses, and tracks the section in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await newPlan(page);
  const nav = page.getByRole("navigation", { name: "Plan sections" });
  await expect(nav).toBeVisible();
  await expect(nav.getByTestId("plan-nav-summary")).toHaveText(
    /^(\d+ of 23 approved|\d+ of 23 done \(\d+ approved, \d+ not applicable\))$/,
  );
  await expect(nav.getByTestId("plan-nav-bar")).toBeHidden();
  // Every section is listed by number and full title, with a text state marker.
  const links = nav.locator(".plan-nav-list a");
  await expect(links).toHaveCount(23);
  await expect(links.first()).toContainText("1. Client and Request Information");
  await expect(nav.getByTestId("nav-item-signatures_attestation")).toContainText(
    "23. Provider Information, Attestation, and Signatures",
  );
  await expect(nav.getByTestId("nav-item-coordination_of_care")).toContainText("Not started");

  // Still visible after scrolling to the bottom of the plan, whole: not pushed up by its container.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(nav).toBeInViewport({ ratio: 1 });
  await expect(nav.getByTestId("nav-item-signatures_attestation")).toBeVisible();
  await expect(nav.getByTestId("nav-item-signatures_attestation")).toHaveAttribute("aria-current", "true");
  await expect(nav.getByTestId("plan-nav-summary")).toBeInViewport({ ratio: 1 });

  // An instant jump back to the top (no section crosses the line on the way) is tracked too.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(nav.getByTestId("nav-item-client_information")).toHaveAttribute("aria-current", "true");
  await page.evaluate(() =>
    window.scrollTo(
      0,
      document.getElementById("section-crisis_plan")!.getBoundingClientRect().top + window.scrollY,
    ),
  );
  await expect(nav.getByTestId("nav-item-crisis_plan")).toHaveAttribute("aria-current", "true");
  await page.evaluate(() => window.scrollTo(0, 0));

  // A skip link lets keyboard users past the column's links to the plan itself.
  const skip = nav.getByTestId("plan-nav-skip");
  // The last link before the column: the client tabs come first on the page.
  await page.getByTestId("client-tabs").getByRole("link").last().focus();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator("#plan-content")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(nav.locator(":focus")).toHaveCount(0);

  // Clicking a late section's title scrolls to it, focuses its heading, and marks it current.
  const target = nav.getByTestId("nav-item-service_recommendations");
  await target.click();
  const section = page.getByTestId("section-service_recommendations");
  await expect(section.locator("h2")).toBeFocused();
  await expect(section.locator("h2")).toBeInViewport();
  await expect(target).toHaveAttribute("aria-current", "true");
  await expect(nav.locator('a[aria-current="true"]')).toHaveCount(1);
  expect(page.url()).toContain("#section-service_recommendations");

  // Scroll-spy: scrolling another section to the top makes it current.
  await page.evaluate(() =>
    document.getElementById("section-crisis_plan")!.scrollIntoView({ block: "start" }),
  );
  await expect(nav.getByTestId("nav-item-crisis_plan")).toHaveAttribute("aria-current", "true");
  await expect(target).not.toHaveAttribute("aria-current", "true");

  // "Next section to review" jumps to the first section not yet approved.
  const next = nav.getByTestId("plan-nav-next");
  await expect(next).toContainText("Next section to review: 1. Client and Request Information");
  await next.click();
  await expect(page.getByTestId("section-client_information").locator("h2")).toBeFocused();

  // The marker follows the card: saving text turns "Not started" into "Edited".
  const key = "coordination_of_care";
  const card = page.getByTestId(`section-${key}`);
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await card.getByTestId(`editor-${key}`).fill("Care is coordinated with the client's providers.");
  await card.getByTestId(`save-${key}`).click();
  await expect(card.getByTestId(`state-${key}`)).toHaveText("edited");
  await expect(nav.getByTestId(`nav-item-${key}`)).toContainText("Edited");
});

test("phones: a sticky top bar names the current section and its menu jumps to a chosen one", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newPlan(page);
  const nav = page.getByRole("navigation", { name: "Plan sections" });
  const bar = nav.getByTestId("plan-nav-bar");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Section 1 of 23: Client and Request Information");
  await expect(nav.locator(".plan-nav-list")).toBeHidden();

  // Escape closes the list and returns focus to the bar.
  await bar.click();
  await expect(bar).toHaveAttribute("aria-expanded", "true");
  await expect(nav.locator(".plan-nav-list")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await expect(bar).toBeFocused();

  // Moving focus out of the open list closes it, so it never covers what has focus.
  await page.keyboard.press("Enter");
  await expect(bar).toHaveAttribute("aria-expanded", "true");
  await nav.getByTestId("nav-item-signatures_attestation").focus();
  await page.keyboard.press("Tab");
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await expect(nav.locator(":focus")).toHaveCount(0);
  // Escape closes it from anywhere, leaving focus where it was when that is outside the list.
  await bar.click();
  await expect(bar).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Escape");
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  await bar.focus();

  // Keyboard: open it, choose a section; the list closes, the section's heading takes focus.
  await page.keyboard.press("Enter");
  await expect(bar).toHaveAttribute("aria-expanded", "true");
  await nav.getByTestId("nav-item-crisis_plan").click();
  await expect(bar).toHaveAttribute("aria-expanded", "false");
  const heading = page.getByTestId("section-crisis_plan").locator("h2");
  await expect(heading).toBeFocused();
  await expect(bar).toContainText("Section 16 of 23: Crisis and Safety Plan");

  // The bar stays on screen and does not cover the section it jumped to.
  await expect(bar).toBeInViewport();
  await expect(async () => {
    const b = (await bar.boundingBox())!;
    const h = (await heading.boundingBox())!;
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(h.y).toBeGreaterThanOrEqual(b.y + b.height);
  }).toPass();

  // The bar keeps one height whatever the title's length, so the plan below does not jump.
  const heights = new Set<number>();
  for (const [key, ordinal] of [
    ["client_information", 1],
    ["group_goals", 0],
    ["telehealth_readiness", 0],
    ["signatures_attestation", 23],
  ] as const) {
    await page.evaluate(
      (k) => document.getElementById(`section-${k}`)!.scrollIntoView({ block: "start" }),
      key,
    );
    const label = await nav.getByTestId(`nav-item-${key}`).locator(".plan-nav-title").innerText();
    await expect(bar).toContainText(label.replace(/^\d+\.\s*/, ""));
    if (ordinal) await expect(bar).toContainText(`Section ${ordinal} of 23`);
    heights.add(Math.round((await nav.boundingBox())!.height));
  }
  expect([...heights]).toHaveLength(1);

  // No horizontal scroll at phone width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
