import { expect, test } from "@playwright/test";
import { TUTORIALS } from "../tutorials/manifest";
import { login, openClient } from "./helpers";

test("Help lists every how-to video and needs sign-in", async ({ page }) => {
  await page.goto("/help");
  await expect(page).toHaveURL(/\/login/);

  await login(page, "rbt@sample-practice.test");
  await page.getByRole("complementary", { name: "Main menu" }).getByRole("link", { name: "Help" }).click();
  await expect(page).toHaveURL(/\/help$/);
  await expect(page.getByRole("heading", { level: 1, name: "Help" })).toBeVisible();
  await expect(page).toHaveTitle("Help · Yoma");
  for (const t of TUTORIALS) {
    const card = page.locator(`article#${t.key}`);
    await expect(card.getByRole("heading", { name: t.title })).toBeVisible();
    const video = card.locator("video");
    if (await video.count()) {
      // A recorded video: same-origin MP4, poster and a default captions track that all load.
      await expect(video).toHaveAttribute("preload", "none");
      await expect(video.locator("track[kind=captions]")).toHaveAttribute("default", "");
      for (const [sel, attr, type] of [
        ["source", "src", "video/mp4"],
        ["track", "src", "text/vtt"],
      ] as const) {
        const src = await video.locator(sel).getAttribute(attr);
        const res = await page.request.get(src!, { headers: { range: "bytes=0-99" } });
        expect(res.status(), src!).toBeLessThan(300);
        expect(res.headers()["content-type"], src!).toContain(type);
      }
      const poster = await page.request.get((await video.getAttribute("poster"))!);
      expect(poster.ok()).toBe(true);
    } else {
      await expect(card.getByText("Video coming soon")).toBeVisible();
    }
  }
  // The reference video ships with the app.
  await expect(page.locator("article#getting-started video")).toHaveCount(1);
});

test("section pages link to their how-to video", async ({ page }) => {
  await login(page, "bcba@sample-practice.test");
  await expect(page.getByTestId("watch-how")).toHaveAttribute("href", "/help#getting-started");
  const id = await openClient(page, "Alpha Testchild");
  await page.goto(`/clients/${id}/intake`);
  await page.getByTestId("watch-how").click();
  await expect(page).toHaveURL(/\/help#intake$/);
  await expect(page.locator("article#intake")).toBeVisible();
  // No link on Help itself.
  await expect(page.getByTestId("watch-how")).toHaveCount(0);
});
