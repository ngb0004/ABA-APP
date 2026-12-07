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
    // Every section has a recorded video.
    const video = card.locator("video");
    await expect(video, t.key).toHaveCount(1);
    // A recorded video: same-origin MP4, poster and a default captions track that all load.
    await expect(video).toHaveAttribute("preload", "none");
    // The videos are narrated: the player must not start muted (and still shows captions).
    await expect(video).not.toHaveAttribute("muted");
    expect(await video.evaluate((v: HTMLVideoElement) => v.muted || v.defaultMuted)).toBe(false);
    await expect(video.locator("track[kind=captions]")).toHaveAttribute("default", "");
    for (const [sel, attr, type] of [
      ["source", "src", "video/mp4"],
      ["track", "src", "text/vtt"],
    ] as const) {
      const src = await video.locator(sel).getAttribute(attr);
      const res = await page.request.get(src!, { headers: { range: "bytes=0-99" } });
      expect(res.status(), src!).toBeLessThan(300);
      expect(res.headers()["content-type"], src!).toContain(type);
      // The video must support seeking: the server answers range requests with partial content.
      if (sel === "source") {
        expect(res.status(), src!).toBe(206);
        expect(res.headers()["accept-ranges"], src!).toBe("bytes");
      }
    }
    const poster = await page.request.get((await video.getAttribute("poster"))!);
    expect(poster.ok()).toBe(true);
  }
  await expect(page.getByText("Video coming soon")).toHaveCount(0);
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
