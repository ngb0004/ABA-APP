/**
 * Team, roles and care teams: the Settings page as the synthetic BCBA. Practice settings (time
 * zone, reminder lead days), what each role can do, inviting a new team member (copy the invite link
 * where the site sends no email), revoking an invite, changing a role, resetting someone's sign-in
 * with your own authenticator code, unlocking a locked sign-in, and choosing a client's care team so
 * BCaBAs and RBTs see only the clients they are assigned to.
 *
 * "Resend invite…" is left out on purpose: after "Send new link" the dialog disappears without
 * showing the new link (reported as an app bug), so the video would teach a step that loses the
 * invite on a site without email.
 *
 * Off camera, before the title card: Jordan Sample's sign-in is locked with a few wrong passwords
 * (from a separate, cookie-less request context), so "Unlock sign-in" has something to show; and the
 * local-only rule reviewer account (curator@yoma-staff.test, which the seed makes a BCBA member of
 * the sample practice so it can sign in) is removed from the practice, since no real practice has it.
 *
 * The pointer here sits just past the lower-right of the label it points at (not on top of it), so
 * the word the caption explains stays readable.
 *
 * The app asks "are you sure?" with the browser's own confirm box, which a headless recording does
 * not draw. The tour draws a look-alike box with the app's exact question just before the real one,
 * then accepts the real one.
 */
import { request, type Locator, type Page } from "playwright";
import { authenticatorCode, USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

/** A fictional person to invite (the .test domain never delivers mail). */
const NEW_PERSON = { name: "Morgan Example", email: "morgan@sample-practice.test" };

/** The tour's private overlay state, for a pointer placed beside its target (see point()). */
type TourInternals = { state: { cursor: { x: number; y: number } | null }; render(): Promise<void> };

/**
 * Like t.point(), but the pointer rests just past the lower-right corner of the target's text (or
 * of the field, for inputs and drop-downs), so it never covers the label being explained.
 */
async function point(t: Tour, target: Locator, opts: { holdMs?: number } = {}) {
  const page = t.page;
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) throw new Error("point(): element is not visible");
  const anchor = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return { right: r.right, bottom: r.bottom };
    // The union of the element's own text lines (block children would otherwise span the row).
    let right = -1;
    let bottom = -1;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const q of Array.from(range.getClientRects())) {
        if (q.width === 0) continue;
        right = Math.max(right, q.right);
        bottom = Math.max(bottom, q.bottom);
      }
    }
    return right > 0 ? { right, bottom } : { right: r.right, bottom: r.bottom };
  });
  const vw = page.viewportSize()?.width ?? 1280;
  const x = Math.round(Math.min(anchor.right + 24, vw - 22));
  const y = Math.round(anchor.bottom + 4);
  const inner = t as unknown as TourInternals;
  inner.state.cursor = { x, y };
  await inner.render();
  await page.mouse.move(x, y, { steps: 12 });
  await t.pause(650);
  await page.evaluate(
    (b) =>
      (
        window as unknown as {
          __tourHighlight?: (b: { x: number; y: number; width: number; height: number }) => void;
        }
      ).__tourHighlight?.(b),
    { x: box.x, y: box.y, width: box.width, height: box.height },
  );
  await t.pause(opts.holdMs ?? 700);
}

/** Like t.click(), with the pointer beside the target (see point()). */
async function click(t: Tour, target: Locator, opts: { holdMs?: number } = {}) {
  await point(t, target, opts);
  await t.page
    .evaluate(() => (window as unknown as { __tourRipple?: () => void }).__tourRipple?.())
    .catch(() => {});
  await target.click();
  await t.page.waitForLoadState("networkidle").catch(() => {});
  await t.pause(500);
}

/** Like t.typeSlow(), with the pointer beside the field so the typing stays in view. */
async function typeSlow(t: Tour, target: Locator, text: string, opts: { delayMs?: number } = {}) {
  await point(t, target, { holdMs: 300 });
  await target.click();
  await target.pressSequentially(text, { delay: opts.delayMs ?? 70 });
  await t.pause(400);
}

/** Scrolls so the element sits near the top of the screen, clear of the caption bar. */
async function bringUp(t: Tour, target: Locator, top = 170) {
  await target.evaluate((el, y) => {
    const r = el.getBoundingClientRect();
    window.scrollBy({ top: r.top - y, behavior: "smooth" });
  }, top);
  await t.pause(900);
}

/**
 * Draws a look-alike of the browser's confirm box with the app's question, points at OK, removes
 * it, and arranges for the real (undrawn) confirm box to be accepted when `act` triggers it.
 */
async function confirmBox(t: Tour, page: Page, message: string, act: () => Promise<void>) {
  await page.evaluate((msg) => {
    const host = document.createElement("div");
    host.id = "tour-confirm";
    host.setAttribute(
      "style",
      "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.18);font-family:system-ui,sans-serif",
    );
    host.innerHTML = `
      <div style="position:absolute;top:16px;left:50%;transform:translateX(-50%);width:460px;
        background:#fff;border-radius:10px;box-shadow:0 8px 30px rgba(0,0,0,.35);padding:20px 22px 16px">
        <div style="font-size:15px;font-weight:600;margin-bottom:10px">This page says</div>
        <div id="tour-confirm-msg" style="font-size:15px;line-height:1.4;color:#222"></div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">
          <span style="padding:7px 18px;border:1px solid #bbb;border-radius:16px;font-size:14px">Cancel</span>
          <span id="tour-confirm-ok" style="padding:7px 24px;background:#1a73e8;color:#fff;border-radius:16px;font-size:14px">OK</span>
        </div>
      </div>`;
    host.querySelector("#tour-confirm-msg")!.textContent = msg;
    document.body.appendChild(host);
  }, message);
  await t.pause(1200);
  await point(t, page.locator("#tour-confirm-ok"), { holdMs: 900 });
  await page.evaluate(() => {
    (window as unknown as { __tourRipple?: () => void }).__tourRipple?.();
  });
  await t.pause(400);
  await page.evaluate(() => document.getElementById("tour-confirm")?.remove());
  page.once("dialog", (d) => void d.accept());
  await act();
  await page.waitForLoadState("networkidle").catch(() => {});
  await t.pause(800);
}

export default defineTour({
  key: "team",
  as: USERS.bcba,
  start: "/settings",
  async run(t) {
    const page = t.page;
    // Off camera: lock Jordan's sign-in with wrong passwords, and allow the clipboard for "Copy".
    await page.goto("/login").catch(() => {});
    const origin = new URL(page.url()).origin;
    const anon = await request.newContext({ baseURL: origin });
    for (let i = 0; i < 5; i++)
      await anon.post("/api/auth/login", {
        data: { email: USERS.bcaba, password: "not-the-right-password" },
      });
    await anon.dispose();
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    // Off camera: take the local-only rule reviewer account out of the practice (see the top).
    await page.goto("/settings");
    const curator = page.locator('tr[data-member="curator@yoma-staff.test"]');
    if (await curator.count()) {
      await curator.getByRole("button", { name: /^Actions for / }).click();
      page.once("dialog", (d) => void d.accept());
      await page.getByRole("menuitem", { name: "Remove from practice" }).click();
      await curator.waitFor({ state: "detached" });
    }

    await t.begin();

    // Practice settings.
    await t.caption("Settings is where a BCBA sets up the practice and the team. Only BCBAs can open it.");
    await point(t, page.getByLabel("Practice name"), { holdMs: 300 });
    await t.caption(
      "The top box holds your practice's details, like its name and the numbers that go on forms.",
    );
    await point(t, page.getByLabel(/^Time zone/), { holdMs: 300 });
    await t.caption("Choose your time zone, so every date and time in Yoma matches your clock.");
    await point(t, page.getByLabel(/^Submit reauths this many days/), { holdMs: 300 });
    await t.caption(
      "This sets how many days before an authorization ends Yoma reminds you to send the reauth.",
    );
    await point(t, page.getByLabel(/^Assessments due before authorization ends/), { holdMs: 300 });
    await t.caption("This sets how early reassessments and outcome measures come due before it ends.");
    await t.clearCaption();
    const save = page.getByRole("button", { name: "Save settings" });
    await bringUp(t, save, 300);
    await point(t, save);
    await t.caption("After any change here, click Save settings.");

    // The team list and what each role can do.
    const team = page.getByTestId("team");
    await t.clearCaption();
    await bringUp(t, team, 40);
    await point(t, team.getByRole("columnheader", { name: "Role" }), { holdMs: 300 });
    await t.caption("Below is your team. Each person's role decides what they can see and do.");
    const roleCell = (email: string) => team.locator(`tr[data-member="${email}"] td`).nth(2);
    await point(t, roleCell("bcba@sample-practice.test"), { holdMs: 300 });
    await t.caption("A BCBA sees every client, approves and signs plans, and manages these settings.");
    await point(t, page.getByLabel("Role for Jordan Sample, BCaBA"), { holdMs: 300 });
    await t.caption("A BCaBA reads plans and enters data, only for the clients they are assigned to.");
    await point(t, page.getByLabel("Role for Riley Sample, RBT"), { holdMs: 300 });
    await t.caption("An RBT enters session data, also only for the clients they are assigned to.");
    await point(t, page.getByLabel("Role for Casey Sample"), { holdMs: 300 });
    await t.caption(
      "An Authorization coordinator handles insurance, documents and packets for every client.",
    );
    await point(t, roleCell("parent@sample-practice.test"), { holdMs: 300 });
    await t.caption("A Parent account can only sign the documents your practice gives them to sign.");
    await point(t, team.getByRole("columnheader", { name: "Sign-in" }), { holdMs: 300 });
    await t.caption(
      "Sign-in shows whether each person has finished setting up their password and authenticator.",
    );

    // Invite someone.
    await t.caption("To add someone, click Add a team member.", { wait: false });
    await click(t, page.getByTestId("add-member"));
    const form = page.getByTestId("member-form");
    await bringUp(t, form, 120);
    await t.caption("Type their name and work email, then pick their role.", { wait: false });
    await typeSlow(t, form.getByLabel("Name"), NEW_PERSON.name);
    await typeSlow(t, form.getByLabel("Email"), NEW_PERSON.email);
    await point(t, form.getByLabel("Role"), { holdMs: 300 });
    await form.getByLabel("Role").selectOption({ label: "RBT" });
    await t.pause(1200);
    await t.caption("You never choose a password for anyone. They get a link and set up their own.", {
      wait: false,
    });
    await click(t, form.getByRole("button", { name: "Send invite" }));
    const invite = page.getByTestId("invite-dialog");
    await invite.waitFor();
    await t.pause(2500);
    await point(t, invite.getByTestId("link-value"), { holdMs: 300 });
    await t.caption("In this demo no email goes out, so Yoma shows the invite link for you to pass on.");
    await t.caption("Click Copy invite link and send it to them. It works once and then expires.", {
      wait: false,
    });
    await click(t, invite.getByRole("button", { name: "Copy invite link" }));
    await t.pause(1500);
    await click(t, invite.getByRole("button", { name: "Close" }));

    // Revoke.
    const row = page.locator(`tr[data-invite="${NEW_PERSON.email}"]`);
    await bringUp(t, row, 220);
    await point(t, row.locator(".badge"), { holdMs: 300 });
    await t.caption("They show as invited until they finish signing up.");
    const inviteMenu = row.getByRole("button", { name: `Actions for invite for ${NEW_PERSON.name}` });
    await t.caption("Invited the wrong person? Open the invite's ⋯ menu and choose Revoke invite.", {
      wait: false,
    });
    await click(t, inviteMenu);
    const revoke = page.getByRole("menuitem", { name: "Revoke invite" });
    await point(t, revoke);
    await confirmBox(t, page, `Revoke the invite for ${NEW_PERSON.name}? The link stops working.`, () =>
      revoke.click(),
    );
    await row.waitFor({ state: "detached" });
    await t.caption("Yoma asks you to confirm, then removes the invite. Its link no longer works.");

    // Change a role.
    const riley = page.getByLabel("Role for Riley Sample, RBT");
    await bringUp(t, riley, 220);
    await point(t, riley, { holdMs: 300 });
    await t.caption("When someone's job changes, like an RBT who becomes a BCaBA, change their role here.");
    await confirmBox(
      t,
      page,
      "Change Riley Sample, RBT's role to BCaBA? They will be signed out.",
      async () => void (await riley.selectOption({ label: "BCaBA" })),
    );
    await point(t, page.getByLabel("Role for Riley Sample, RBT"), { holdMs: 300 });
    await t.caption("They are signed out, and sign back in with the new role's access.");

    // Reset sign-in.
    const casey = page.locator('tr[data-member="coordinator@sample-practice.test"]');
    await t.caption("Lost phone or forgotten password? Open the person's ⋯ menu and choose Reset sign-in.", {
      wait: false,
    });
    await click(t, casey.getByRole("button", { name: "Actions for Casey Sample" }));
    await click(t, page.getByRole("menuitem", { name: "Reset sign-in…" }));
    const resetDialog = page.getByRole("dialog");
    await point(t, resetDialog.getByText(/has lost their phone/), { holdMs: 300 });
    await t.caption(
      "First check it's really them asking. Their old password and authenticator stop working.",
    );
    await t.caption("To confirm it's you, type the code from your own authenticator app.", { wait: false });
    await typeSlow(t, resetDialog.locator("#step-up-code"), await authenticatorCode(USERS.bcba), {
      delayMs: 140,
    });
    await t.pause(1200);
    await click(t, resetDialog.getByRole("button", { name: "Reset sign-in" }));
    await resetDialog.getByTestId("one-time-link").waitFor();
    await t.caption(
      "They get a one-time link to choose a new password and set up their authenticator again.",
    );
    await click(t, resetDialog.getByRole("button", { name: "Done" }));
    await point(t, casey.locator(".badge"), { holdMs: 300 });
    await t.caption("Their sign-in now shows that a reset link was sent.");

    // Unlock.
    const jordan = page.locator('tr[data-member="bcaba@sample-practice.test"]');
    await point(t, jordan.locator(".badge"), { holdMs: 300 });
    await t.caption("After several wrong tries, Yoma locks a sign-in for a while, to stop someone guessing.");
    await t.caption("If you know it was really them, choose Unlock sign-in from their ⋯ menu.", {
      wait: false,
    });
    await click(t, jordan.getByRole("button", { name: "Actions for Jordan Sample, BCaBA" }));
    const unlock = page.getByRole("menuitem", { name: "Unlock sign-in" });
    await point(t, unlock);
    await confirmBox(
      t,
      page,
      "Unlock Jordan Sample, BCaBA's sign-in now? They still need their password and authenticator.",
      () => unlock.click(),
    );
    await jordan.locator(".badge").waitFor({ state: "detached" });
    await point(t, jordan.getByRole("cell", { name: "set up" }), { holdMs: 300 });
    await t.caption("They can sign in again, still with their password and authenticator code.");

    // Care team.
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.caption("Next, choose who works with each client. Open Clients, then a client.", { wait: false });
    await click(t, nav.getByRole("link", { name: "Clients" }));
    await page.getByRole("heading", { name: "Clients" }).waitFor();
    await t.pause(1200);
    await click(t, page.getByRole("link", { name: "Alpha Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    const care = page.getByTestId("care-team");
    await bringUp(t, care, 150);
    await point(t, care.getByRole("heading", { name: "Care team" }), { holdMs: 300 });
    await t.caption("Care team lists the staff who work with this client.");
    await t.caption(
      "BCaBAs and RBTs see only the clients they are on, so each person sees only what they need.",
    );
    const assign = care.getByTestId("assign-staff");
    await point(t, assign, { holdMs: 300 });
    await t.caption("To add someone, pick their name from Assign staff.", { wait: false });
    const jordanValue = await assign.locator("option", { hasText: "Jordan Sample" }).getAttribute("value");
    await t.pause(1500);
    await assign.selectOption(jordanValue!);
    await care.getByText("Jordan Sample, BCaBA").waitFor();
    await t.pause(800);
    await point(t, care.getByText("Jordan Sample, BCaBA"), { holdMs: 300 });
    await t.caption("Jordan can now see this client. To take someone off, use the ⋯ menu on their row.");
    await point(t, care.getByText("sees every client"), { holdMs: 300 });
    await t.caption("BCBAs and authorization coordinators see every client, whatever the care team.");

    await t.finish(
      "You can invite your team, set each role, help with sign-ins, and choose who sees each client.",
    );
  },
});
