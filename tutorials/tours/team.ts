/**
 * Team, roles and care teams: the Settings page as the synthetic BCBA (an admin). The practice box in
 * brief; the team list and the plan badge; what each role can do; the Admin checkbox (an add-on to
 * any role; the last admin's box is locked); inviting someone (the link dialog where the site sends
 * no email), resending the invite (the new link stays on screen) and where Revoke invite is;
 * changing a role; resetting a sign-in with your own authenticator code; unlocking a locked sign-in;
 * read-only "View as" with its banner; removing a member and choosing who takes over each of their
 * clients; the "Needs a care team" alert on the Caseload and assigning staff on the client's page;
 * and, at the end, how Settings looks for a one-person practice on the Solo plan.
 *
 * Off camera, before the title card: Jordan Sample's sign-in is locked with a few wrong passwords
 * (from a separate, cookie-less request context), so "Unlock sign-in" has something to show; and a
 * new synthetic client, Hotel Testchild, is added with nobody on its care team, so the Caseload shows
 * "Needs a care team" (the seeded clients all have the BCBA as supervisor). At the end the recording
 * signs in as the Solo practice's BCBA through the sign-in API (no secret is shown).
 *
 * The pointer here sits just past the lower-right of the label it points at (not on top of it), so
 * the word the caption explains stays readable.
 *
 * The app asks "are you sure?" with the browser's own confirm box, which a headless recording does
 * not draw. The tour draws a look-alike box with the app's exact question just before the real one,
 * then accepts the real one.
 */
import { request, type Locator, type Page } from "playwright";
import { authenticatorCode, demoPassword, USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

/** Blurs (in the recording only) the step-up code field and the one-time link boxes. */
const REDACT_CSS = `
[data-testid="link-value"], #step-up-code {
  color: transparent !important; caret-color: transparent !important;
  text-shadow: 0 0 10px rgba(20, 20, 20, 0.9) !important;
}
[data-testid="link-value"]::selection, #step-up-code::selection { background: transparent; }`;
const REDACT_SCRIPT = `(() => {
  const add = () => {
    const s = document.createElement("style");
    s.setAttribute("data-tour-redact", "");
    s.textContent = ${JSON.stringify(REDACT_CSS)};
    document.head.appendChild(s);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", add);
  else add();
})();`;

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

const SOLO_BCBA = "solo@solo-practice.test";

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
    // Off camera: a new (fictional) client with nobody on its care team yet.
    const hotel = await page.request.post("/api/clients", {
      data: {
        firstName: "Hotel",
        lastName: "Testchild",
        dob: "2021-05-06",
        serviceAddress: { line1: "9 Fiction Way", city: "Example City", state: "GA", zip: "30000" },
        guardians: [{ name: "Lee Testchild", relationship: "mother", legalCustody: true, canSign: true }],
        fictional: true,
      },
    });
    if (!hotel.ok()) throw new Error(`Could not add the client (${hotel.status()})`);
    // Video only: blur what the BCBA types as her own authenticator code and the one-time invite and
    // sign-in links, so the video never shows a sign-in code or a link token (even throwaway ones).
    await page.context().addInitScript({ content: REDACT_SCRIPT });

    await t.begin();

    // Practice settings, briefly.
    await t.caption("Settings is where you set up your practice and your team. Only admins can open it.");
    await point(t, page.getByLabel("Practice name"), { holdMs: 300 });
    await t.caption(
      "The Practice box holds details like your name, time zone and reminder days. Change them, then Save settings.",
    );

    // The team list, the plan and the roles.
    const team = page.getByTestId("team");
    await t.clearCaption();
    await bringUp(t, team, 40);
    await point(t, team.getByRole("columnheader", { name: "Role" }), { holdMs: 300 });
    await t.caption("Below is your team. Each person's role decides what they can see and do.");
    const roleCell = (email: string) => team.locator(`tr[data-member="${email}"] td`).nth(2);
    await point(t, roleCell("bcba@sample-practice.test"), { holdMs: 300 });
    await t.caption("A BCBA sees every client, and approves and signs the clinical work.");
    await point(t, page.getByLabel("Role for Riley Sample, RBT"), { holdMs: 300 });
    await t.caption("BCaBAs and RBTs see only the clients they're assigned to, and enter data for them.");
    await point(t, page.getByLabel("Role for Casey Sample"), { holdMs: 300 });
    await t.caption(
      "An Authorization coordinator handles insurance and packets. A Parent can only sign documents.",
    );

    // The Admin checkbox.
    const adminBox = (name: string) => page.getByLabel(`Admin: ${name}`).locator("xpath=..");
    await point(t, adminBox("Jordan Sample, BCaBA"), { holdMs: 300 });
    await t.caption(
      "Admin is an add-on to any role. Admins manage the team and settings, and see every client.",
    );
    await t.caption("It never lets anyone sign clinical work. That stays with their role.");
    await point(t, adminBox("Avery Sample, BCBA"), { holdMs: 300 });
    await t.caption("Every practice needs at least one admin, so the last admin's box is locked.");

    // Invite someone.
    await t.caption("To add someone, click Add a team member.", { wait: false });
    await click(t, page.getByTestId("add-member"));
    const form = page.getByTestId("member-form");
    await bringUp(t, form, 120);
    await t.caption("Type their name and work email, then pick their role.", { wait: false });
    await typeSlow(t, form.getByLabel("Name"), NEW_PERSON.name, { delayMs: 50 });
    await typeSlow(t, form.getByLabel("Email"), NEW_PERSON.email, { delayMs: 50 });
    await point(t, form.getByLabel("Role"), { holdMs: 300 });
    await form.getByLabel("Role").selectOption({ label: "RBT" });
    await t.pause(1200);
    await t.caption("You never choose a password for anyone. They get a link and set up their own.", {
      wait: false,
    });
    await click(t, form.getByRole("button", { name: "Send invite" }));
    const invite = page.getByTestId("invite-dialog");
    await invite.waitFor();
    await t.pause(1500);
    await point(t, invite.getByTestId("link-value"), { holdMs: 300 });
    await t.caption("This site sends no email, so Yoma shows you the invite link to pass on yourself.");
    await t.caption("Click Copy invite link and send it to them. It works once, then expires.", {
      wait: false,
    });
    await click(t, invite.getByRole("button", { name: "Copy invite link" }));
    await t.pause(1200);
    await click(t, invite.getByRole("button", { name: "Close" }));

    // Resend (the new link stays on screen) and where Revoke is.
    const row = page.locator(`tr[data-invite="${NEW_PERSON.email}"]`);
    await bringUp(t, row, 220);
    await point(t, row.locator(".badge"), { holdMs: 300 });
    await t.caption("They show as invited until they sign up. Lost the link? Open the invite's ⋯ menu.", {
      wait: false,
      say: "They show as invited until they sign up. Lost the link? Open the invite's three-dot menu.",
    });
    await click(t, row.getByRole("button", { name: `Actions for invite for ${NEW_PERSON.name}` }));
    await point(t, page.getByRole("menuitem", { name: "Revoke invite" }), { holdMs: 300 });
    await t.caption(
      "Revoke invite cancels it. Resend invite makes a new link, and the old one stops working.",
      {
        wait: false,
      },
    );
    await click(t, page.getByRole("menuitem", { name: "Resend invite…" }));
    const resend = page.getByRole("dialog", { name: `Resend invite: ${NEW_PERSON.name}` });
    await click(t, resend.getByRole("button", { name: "Send new link" }));
    await resend.getByTestId("link-value").waitFor();
    await point(t, resend.getByTestId("link-value"), { holdMs: 300 });
    await t.caption("The new link stays here until you copy it and click Done.");
    await click(t, resend.getByRole("button", { name: "Done" }));

    // Change a role.
    const riley = page.getByLabel("Role for Riley Sample, RBT");
    await bringUp(t, riley, 220);
    await point(t, riley, { holdMs: 300 });
    await t.caption("To change someone's role, pick a new one here. Yoma asks first, then signs them out.");

    // Reset sign-in.
    const casey = page.locator('tr[data-member="coordinator@sample-practice.test"]');
    await t.caption("Lost phone or password? Once you've checked it's really them, choose Reset sign-in.", {
      wait: false,
      say: "Lost phone, or password? Once you've checked it's really them, choose Reset sign-in from their three-dot menu.",
    });
    await click(t, casey.getByRole("button", { name: "Actions for Casey Sample" }));
    await click(t, page.getByRole("menuitem", { name: "Reset sign-in…" }));
    const resetDialog = page.getByRole("dialog");
    await t.caption("To confirm it's you, type the code from your own authenticator app.", { wait: false });
    await typeSlow(t, resetDialog.locator("#step-up-code"), await authenticatorCode(USERS.bcba), {
      delayMs: 140,
    });
    await t.pause(800);
    await click(t, resetDialog.getByRole("button", { name: "Reset sign-in" }));
    await resetDialog.getByTestId("one-time-link").waitFor();
    await t.caption("Their old sign-in stops working, and they get a one-time link to set up a new one.");
    await click(t, resetDialog.getByRole("button", { name: "Done" }));

    // Unlock.
    const jordan = page.locator('tr[data-member="bcaba@sample-practice.test"]');
    await point(t, jordan.locator(".badge"), { holdMs: 300 });
    await t.caption(
      "Too many wrong tries lock a sign-in, to stop guessing. If it was really them, unlock it.",
      {
        wait: false,
        say: "Too many wrong tries lock a sign-in, to stop guessing. If it was really them, you can unlock it.",
      },
    );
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

    // View as (read only).
    const rileyRow = page.locator('tr[data-member="rbt@sample-practice.test"]');
    await t.caption("Want to see what a team member sees? Choose View as from their ⋯ menu.", {
      wait: false,
      say: "Want to see what a team member sees? Choose View as, from their three-dot menu.",
    });
    await click(t, rileyRow.getByRole("button", { name: "Actions for Riley Sample, RBT" }));
    await click(t, page.getByRole("menuitem", { name: "View as…" }));
    const viewDialog = page.getByRole("dialog", { name: "View as Riley Sample, RBT (read only)" });
    await point(t, viewDialog.getByText(/See the app exactly as/), { holdMs: 300 });
    await t.caption("It's read only, so nothing can be changed. Use it to check what someone can open.");
    await click(t, viewDialog.getByTestId("view-as-start"));
    const banner = page.getByTestId("view-as-banner");
    await banner.waitFor();
    await page.getByRole("heading", { name: "Caseload" }).waitFor();
    await t.pause(800);
    await point(t, banner.locator("strong"), { holdMs: 300 });
    await t.caption(
      "A banner stays at the top the whole time, so you always know you're viewing as someone.",
    );
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await point(t, page.locator(".stat").first(), { holdMs: 300 });
    await t.caption("Riley sees only Alpha and Charlie, and no Settings or Audit log in the menu.");
    await point(t, banner.getByTestId("view-as-exit"), { holdMs: 300 });
    await t.caption("Everything you open is still logged under your own name. Click Exit when you're done.");
    await click(t, banner.getByTestId("view-as-exit"), { holdMs: 200 });
    await page.getByRole("heading", { name: "Practice settings" }).waitFor();
    await t.pause(800);

    // Remove a member and reassign their clients.
    const rileyAgain = page.locator('tr[data-member="rbt@sample-practice.test"]');
    await bringUp(t, rileyAgain, 260);
    await t.caption("When someone leaves, open their ⋯ menu and choose Remove from practice.", {
      wait: false,
      say: "When someone leaves, open their three-dot menu, and choose Remove from practice.",
    });
    await click(t, rileyAgain.getByRole("button", { name: "Actions for Riley Sample, RBT" }));
    await click(t, page.getByRole("menuitem", { name: "Remove from practice…" }));
    const remove = page.getByTestId("remove-member");
    await remove.getByTestId("reassign-row").first().waitFor();
    await t.pause(600);
    await point(t, remove.getByText("Who takes over each of their clients?"), { holdMs: 300 });
    await t.caption("Yoma lists their clients, so you can choose who takes over each one.");
    const alphaPick = remove.getByLabel("Who takes over Alpha Testchild");
    await point(t, alphaPick, { holdMs: 300 });
    await t.caption("Alpha goes to Jordan. Charlie still has Jordan and Avery, so leave it for later.", {
      wait: false,
    });
    await t.pause(1500);
    await alphaPick.selectOption({ label: "Jordan Sample, BCaBA (BCaBA)" });
    await t.pause(1500);
    await point(t, remove.getByLabel("Who takes over Charlie Testchild"), { holdMs: 300 });
    await t.pause(1200);
    await click(t, remove.getByTestId("remove-member-confirm"));
    await rileyAgain.waitFor({ state: "detached" });
    await t.caption(
      "Riley is signed out everywhere at once. Their past work stays in the record under their name.",
    );

    // Needs a care team.
    await t.caption("A client with no one on its care team is flagged on the Caseload, for admins.", {
      wait: false,
    });
    await click(t, nav.getByRole("link", { name: "Caseload" }));
    await page.getByRole("heading", { name: "Caseload" }).waitFor();
    const flag = page.getByTestId("needs-care-team");
    await flag.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
    await t.pause(900);
    await point(t, flag, { holdMs: 300 });
    await t.caption("Hotel is a new client, so it shows Needs a care team. Open the client to fix it.", {
      wait: false,
    });
    await t.pause(1500);
    await click(t, page.getByRole("link", { name: "Hotel Testchild" }).first());
    await page.getByRole("heading", { level: 1 }).waitFor();
    const care = page.getByTestId("care-team");
    await bringUp(t, care, 150);
    const assign = care.getByTestId("assign-staff");
    await point(t, assign, { holdMs: 300 });
    await t.caption("Pick a name from Assign staff. That person can now see this client.", { wait: false });
    const jordanValue = await assign.locator("option", { hasText: "Jordan Sample" }).getAttribute("value");
    await t.pause(1500);
    await assign.selectOption(jordanValue!);
    await care.getByText("Jordan Sample, BCaBA").waitFor();
    await t.pause(800);
    await point(t, care.getByText("Jordan Sample, BCaBA"), { holdMs: 300 });
    await t.caption("Jordan is on Hotel's care team now. To take someone off, use the ⋯ menu on their row.", {
      say: "Jordan is on Hotel's care team now. To take someone off, use the three-dot menu on their row.",
    });

    // The Solo plan (signed in as the Solo practice's BCBA, off screen).
    await t.caption("Last, here's Settings for a one-person practice on the Solo plan.", { wait: false });
    const login = await page.request.post("/api/auth/login", {
      data: { email: SOLO_BCBA, password: demoPassword() },
    });
    if (!login.ok()) throw new Error(`Solo sign-in failed (${login.status()})`);
    const mfa = await page.request.post("/api/auth/mfa", {
      data: { code: await authenticatorCode(SOLO_BCBA) },
    });
    if (!mfa.ok()) throw new Error(`Solo sign-in code failed (${mfa.status()})`);
    await t.goto("/settings");
    const soloTeam = page.getByTestId("team");
    await bringUp(t, soloTeam, 120);
    await point(t, soloTeam.getByTestId("practice-plan"), { holdMs: 300 });
    await t.caption(
      "On the Solo plan you have one account, and you're the whole care team for every client.",
    );
    await point(t, page.getByTestId("upgrade-plan"), { holdMs: 300 });
    await t.caption("Upgrade to Organization when you're ready to add staff, care teams and admins.");

    await t.finish(
      "You can invite your team, set roles and admins, view as someone, and choose who sees each client.",
    );
  },
});
