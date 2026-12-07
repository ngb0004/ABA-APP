/**
 * Reference tour: signing in and finding your way around. Starts signed out, signs in on camera as
 * the synthetic BCBA, walks the caseload and the menu, opens one client, and signs out.
 */
import { authenticatorCode, demoPassword, USERS } from "../auth";
import { defineTour } from "../tour";

export default defineTour({
  key: "getting-started",
  as: null,
  start: "/login",
  async run(t) {
    const page = t.page;
    await t.begin();

    await t.caption(
      "Yoma keeps each client's plans, goals and reauthorizations in one place. First, sign in.",
    );
    await t.caption("Type the email address your practice used to invite you.", { wait: false });
    await t.typeSlow(page.locator("#email"), USERS.bcba);
    await t.pause(1200);
    await t.caption("Then type your password. It shows as dots, so no one can read it over your shoulder.", {
      wait: false,
    });
    await t.typeSlow(page.locator("#password"), demoPassword(), { delayMs: 60 });
    await t.pause(2600);
    await t.click(page.getByRole("button", { name: "Continue" }));

    await t.caption("Next, open the authenticator app on your phone and type the 6-digit code it shows.");
    await t.caption("This second step keeps client information safe, even if someone learns your password.", {
      wait: false,
    });
    await t.typeSlow(page.locator("#code"), await authenticatorCode(USERS.bcba), { delayMs: 140 });
    await t.pause(2200);
    await t.click(page.getByRole("button", { name: "Verify" }));
    await page.getByRole("heading", { name: "Caseload" }).waitFor();

    await t.caption("This is your caseload. It's the first page you see each time you sign in.");
    await t.point(page.locator(".stats"), { holdMs: 300 });
    await t.caption(
      "These boxes count your active clients, the deadlines coming up, and the alerts waiting for you.",
    );
    await t.point(page.getByRole("heading", { name: "Due in the next 60 days" }), { holdMs: 300 });
    await t.caption(
      "This list shows every deadline in the next 60 days, like reauthorizations, soonest first.",
    );
    await t.point(page.getByRole("heading", { name: "Alerts" }), { holdMs: 300 });
    await t.caption(
      "Alerts point out problems early, like an authorization about to end, so you can act in time.",
    );

    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.point(nav.getByRole("link", { name: "Caseload" }), { holdMs: 300 });
    await t.caption("The menu on the left takes you to each part of the app.");
    await t.point(nav.getByRole("link", { name: "Clients" }));
    await t.caption("Clients holds each child's record: intake, assessments, goals, plans and sessions.");
    await t.point(nav.getByRole("link", { name: "Payor rules" }));
    await t.caption(
      "Payor rules shows what each insurance company asks for, and where each rule comes from.",
    );
    await t.point(nav.getByRole("link", { name: "Audit log" }));
    await t.caption("The audit log records who did what, and when. Only BCBAs see it.");
    await t.point(nav.getByRole("link", { name: "Settings" }));
    await t.caption(
      "Settings, also for BCBAs, is where you add your team and choose which clients each person sees.",
    );
    await t.point(nav.getByRole("link", { name: "Help" }));
    await t.caption("Help has a short video like this one for every part of the app.");

    await t.caption("Let's open a client. Click Clients in the menu.", { wait: false });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    await page.getByRole("heading", { name: "Clients" }).waitFor();
    await t.caption("Every client in your practice is listed here. Click a name to open that client.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.caption("This is the client's page. It shows their insurance, authorization and alerts.");
    await t.point(page.getByRole("link", { name: "Intake" }), { holdMs: 300 });
    await t.caption(
      "The tabs along the top open each part of the record: intake, assessments, goals, plans and more.",
    );
    await t.point(page.getByTestId("watch-how"));
    await t.caption("On most pages, Watch how opens the video for that page.");

    await t.point(page.locator(".topbar .who"));
    await t.caption("Your name and role show here. What you can see and change depends on your role.");
    await t.caption(
      "Click your name to open your own preferences, such as whether Yoma celebrates an approval.",
    );
    await t.point(page.locator(".topbar .demo-pill"));
    await t.caption("This version holds fictional clients only. Never type in real client information.");
    await t.point(page.getByRole("button", { name: "Sign out" }));
    await t.caption(
      "When you're done, click Sign out. If you step away, Yoma warns you, then signs you out.",
      {
        extraMs: 500,
      },
    );
    await t.click(page.getByRole("button", { name: "Sign out" }));
    await page.locator("#email").waitFor();
    await t.caption("You're signed out, and back at the sign-in page.");

    await t.finish("You can sign in, read your caseload, and find every part of the app.");
  },
});
