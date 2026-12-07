/**
 * Adding and managing clients: the client list, adding a new (fictional) client, the client page,
 * the ⋯ menu, marking a client inactive, finding it on the Inactive tab, and reactivating it.
 * Signed in as the synthetic BCBA (only a BCBA adds clients and changes their status).
 */
import type { Locator, Page } from "playwright";
import { USERS } from "../auth";
import { defineTour, readingMs, type Tour } from "../tour";

/** Scrolls an element to the middle of the screen, clear of the caption bar at the bottom. */
async function center(target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await target.page().waitForTimeout(700);
}

/**
 * Adds empty room under the page (tour only, nothing in the app changes) so the buttons at the very
 * bottom of a form can scroll up above the caption bar.
 */
async function roomBelow(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = "main { padding-bottom: 120px; }";
      document.head.appendChild(s);
    });
  });
}

/**
 * Shows the caption asking for a click on a button that closes a dialog, points at the button, and
 * clicks only once the caption has been up for its full reading time, so the caption never outlives
 * the dialog. After the click the outline is moved off screen at once, so it is not left over
 * whatever the page shows next.
 */
async function captionThenClick(t: Tour, text: string, target: Locator) {
  const start = Date.now();
  await t.caption(text, { wait: false });
  await t.point(target, { holdMs: 300 });
  const left = readingMs(text) - (Date.now() - start);
  if (left > 0) await t.pause(left);
  const page = target.page();
  await page.evaluate(() => (window as unknown as TourHooks).__tourRipple?.()).catch(() => {});
  await target.click();
  await hideOutline(page);
}

type TourHooks = {
  __tourRipple?: () => void;
  __tourHighlight?: (b: { x: number; y: number; width: number; height: number }) => void;
};

/** Moves the outline off screen (it would otherwise stay where it was for about a second). */
async function hideOutline(page: Page) {
  await page
    .evaluate(() =>
      (window as unknown as TourHooks).__tourHighlight?.({ x: -9999, y: -9999, width: 0, height: 0 }),
    )
    .catch(() => {});
}

export default defineTour({
  key: "clients",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    await roomBelow(page);
    await t.begin();

    // The client list
    await t.point(page.getByTestId("tab-active"));
    await t.caption("Clients lists every child your practice serves. The Active tab shows who you see now.");
    await t.point(page.getByRole("columnheader", { name: "Authorization" }));
    await t.caption(
      "Each row shows the insurance, the current authorization, and the day it ends. So you can see what is coming up.",
    );

    // Add a new client
    await t.caption("To add a child, click New client.", { wait: false });
    await t.click(page.getByTestId("new-client"));
    await page.getByRole("heading", { name: "New client" }).waitFor();
    await t.point(page.locator(".alert.warn").first());
    await t.caption("For now, Yoma holds made-up clients only. Never type in a real child's details.");

    const f = page.getByTestId("new-client-form");
    await t.caption("Type the child's name the way it should appear on plans and letters.", { wait: false });
    await t.typeSlow(f.getByLabel("First name", { exact: true }), "Delta");
    await t.typeSlow(f.getByLabel("Last name", { exact: true }), "Testchild");
    await t.caption("Add the date of birth. Yoma works out the child's age from it.", { wait: false });
    const dob = f.getByLabel("Date of birth", { exact: true });
    await t.point(dob, { holdMs: 300 });
    await dob.fill("2021-05-06");
    await t.pause(1200);

    await t.caption("Then the address where sessions happen. Some payor rules depend on the state.", {
      wait: false,
    });
    await t.typeSlow(f.getByLabel("Service address", { exact: true }), "4 Fiction Way");
    await t.typeSlow(f.getByLabel("City", { exact: true }), "Example City");
    await t.typeSlow(f.getByLabel("ZIP", { exact: true }), "30000");
    await t.pause(600);

    await t.point(f.getByText("Payor events that have occurred"), { holdMs: 300 });
    await t.caption(
      "Tick a payor event only if it has happened. Next to each one, Yoma shows the form that payor asks for.",
    );

    const addGuardian = f.getByRole("button", { name: "Add guardian" });
    await center(addGuardian);
    await t.caption("Now add each parent or guardian. Click Add guardian.", { wait: false });
    await t.click(addGuardian);
    await t.typeSlow(f.getByLabel("Name", { exact: true }), "Dana Testparent");
    await t.typeSlow(f.getByLabel("Relationship", { exact: true }), "mother");
    await t.caption("Tick Legal custody if it applies, and May sign if this parent signs the plan.", {
      wait: false,
    });
    await t.click(f.getByLabel("Legal custody", { exact: true }));
    await t.click(f.getByLabel("May sign", { exact: true }));
    await t.pause(1200);

    const fictional = f.getByLabel(/This client is fictional/);
    await center(fictional);
    await t.caption("Confirm the client is made up. Yoma won't save without this tick.", { wait: false });
    await t.click(fictional);
    await t.pause(1800);
    const create = f.getByTestId("new-client-form-submit");
    await center(create);
    await t.caption("Then click Create client.", { wait: false });
    await t.click(create);
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.pause(800);

    // The client page
    await t.caption("This is the child's page. Everything about this client starts here.");
    await t.point(page.getByTestId("client-tabs"));
    await t.caption(
      "The tabs along the top open each part of the record: intake, assessments, goals, the treatment plan, and records.",
    );
    const clientPanel = page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Client" }) });
    await t.point(clientPanel);
    await t.caption(
      "Here are the details you just typed. You add insurance and diagnoses on the Records tab.",
    );
    const pending = page.getByTestId("signers-pending");
    await center(pending);
    await t.point(pending);
    await t.caption(
      "Dana is marked May sign. Yoma lists her as a signer once the parent intake records who has custody.",
    );
    const safety = page.getByRole("heading", { name: "Staff safety summary" });
    await t.point(safety);
    await t.caption(
      "After the intake, safety notes such as allergies show here, so every staff member sees them.",
    );

    // Care team
    const team = page.getByTestId("care-team");
    const assign = team.getByTestId("assign-staff");
    await center(assign);
    await t.point(team.getByRole("heading", { name: "Care team" }));
    await t.caption(
      "Care team is who works with this child. BCaBAs and RBTs who aren't admins only see the clients they're assigned to.",
    );
    await t.caption("Choose a person in Assign staff to add them.", { wait: false });
    await t.point(assign, { holdMs: 600 });
    const riley = await assign.locator("option", { hasText: "Riley" }).first().getAttribute("value");
    await assign.selectOption(riley!);
    await team.getByTestId("care-team-member").filter({ hasText: "Riley" }).waitFor();
    await t.pause(800);
    await t.point(team.getByTestId("care-team-member").filter({ hasText: "Riley" }));
    await t.caption("Riley can now open this client.");
    await t.caption(
      "On an Organization plan, admins see Needs a care team on the caseload for a client with nobody assigned.",
    );

    // Treatment plan panel
    const planPanel = page.getByTestId("overview-plan");
    await center(planPanel);
    await t.point(planPanel);
    await t.caption(
      "Treatment plan shows the plan in progress. When you're ready, you start the first plan from here.",
    );

    // The ⋯ menu
    const menu = page.getByRole("button", { name: "Actions for client" });
    await center(menu);
    await t.caption("Less common actions are in the ⋯ menu next to the name. Only a BCBA sees it.", {
      wait: false,
      say: "Less common actions are in the menu with three dots, next to the name. Only a BCBA sees it.",
    });
    await t.click(menu);
    await t.point(page.getByRole("menuitem", { name: "Client record export…" }));
    await t.caption("Client record export makes a copy of the whole record, for when a family asks for one.");
    await t.point(page.getByRole("menuitem", { name: "Mark inactive…" }));
    await t.caption("Mark inactive is for a child who stops services, for example after a move.", {
      wait: false,
    });
    await t.pause(1500);
    await t.click(page.getByRole("menuitem", { name: "Mark inactive…" }));

    const dialog = page.getByRole("dialog", { name: "Mark client inactive" });
    await dialog.waitFor();
    await t.point(dialog.locator("p.muted"));
    await t.caption(
      "Alerts and due dates stop for an inactive client. Nothing is deleted, and every record stays readable.",
    );
    await t.caption("Check the date, then choose the reason.", { wait: false });
    const reason = dialog.getByLabel("Reason");
    await t.point(dialog.getByLabel("Inactive since"), { holdMs: 1200 });
    await t.point(reason, { holdMs: 300 });
    await reason.selectOption({ label: "Transferred to another provider" });
    await t.pause(1200);
    await captionThenClick(
      t,
      "Click Mark inactive to save.",
      dialog.getByRole("button", { name: "Mark inactive" }),
    );
    const banner = page.getByTestId("inactive-banner");
    await banner.waitFor();
    await hideOutline(page);
    await t.caption("A banner now shows the date and reason on every page for this client.", { wait: false });
    await t.point(banner, { holdMs: 3000 });
    await t.caption(
      "You can still fix things like insurance. New plans, sessions and goal data wait until the client is active again.",
    );

    // The Inactive tab
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.caption("Inactive clients leave the Active list. To find one, go back to Clients.", {
      wait: false,
    });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    await page.getByTestId("tab-inactive").waitFor();
    await t.pause(800);
    await t.caption("Then open the Inactive tab.", { wait: false });
    await t.click(page.getByTestId("tab-inactive"));
    await page.waitForURL(/status=inactive/);
    await t.pause(600);
    const row = page.getByRole("row").filter({ hasText: "Delta Testchild" });
    await t.point(row);
    await t.caption("Here she is, with the date and the reason.");

    // Reactivate
    await t.caption("If the family comes back, open the client.", { wait: false });
    await t.click(row.getByRole("link", { name: "Delta Testchild" }));
    await page.getByTestId("inactive-banner").waitFor();
    await t.pause(600);
    const menu2 = page.getByRole("button", { name: "Actions for client" });
    await t.caption("Open the ⋯ menu and choose Reactivate.", {
      wait: false,
      say: "Open the menu with three dots, and choose Reactivate.",
    });
    await t.click(menu2);
    await t.click(page.getByRole("menuitem", { name: "Reactivate" }));
    const re = page.getByRole("dialog", { name: "Reactivate client" });
    await re.waitFor();
    await t.point(re.locator("p").first());
    await captionThenClick(
      t,
      "Alerts and due dates come back. Click Reactivate client.",
      re.getByRole("button", { name: "Reactivate client" }),
    );
    await page.getByTestId("inactive-banner").waitFor({ state: "detached" });
    await hideOutline(page);
    await t.caption(
      "The client is active again, with every record in place. The audit log keeps the history.",
      {
        wait: false,
      },
    );
    await t.point(page.getByRole("heading", { level: 1 }), { holdMs: 3500 });

    await t.finish(
      "You can add a client, find your way around the client page, build the care team, and mark a client inactive or active.",
    );
  },
});
