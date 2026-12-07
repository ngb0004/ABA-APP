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
    await t.caption("For each client you see the insurance, the current authorization and the day it ends.");

    // Add a new client
    await t.caption("To add a client, click New client.", { wait: false });
    await t.click(page.getByTestId("new-client"));
    await page.getByRole("heading", { name: "New client" }).waitFor();
    await t.point(page.locator(".alert.warn").first());
    await t.caption(
      "For now Yoma holds fictional clients only. Use made-up names, dates and addresses, never a real child.",
    );

    const f = page.getByTestId("new-client-form");
    await t.caption("Type the child's name, as it should appear on plans and letters.", { wait: false });
    await t.typeSlow(f.getByLabel("First name", { exact: true }), "Delta");
    await t.typeSlow(f.getByLabel("Last name", { exact: true }), "Testchild");
    await t.caption("Add the date of birth. Yoma works out the child's age from it.", { wait: false });
    const dob = f.getByLabel("Date of birth", { exact: true });
    await t.point(dob, { holdMs: 300 });
    await dob.fill("2021-05-06");
    await t.pause(1200);

    await t.caption("Then the address where sessions happen. Payor rules can depend on the state.", {
      wait: false,
    });
    await t.typeSlow(f.getByLabel("Service address", { exact: true }), "4 Fiction Way");
    await t.typeSlow(f.getByLabel("City", { exact: true }), "Example City");
    await t.typeSlow(f.getByLabel("ZIP", { exact: true }), "30000");
    await t.pause(800);

    await t.caption(
      "Preferred name, Sex, Has an IEP or IFSP and the payor events are optional. Fill or tick them only if they apply.",
      { wait: false },
    );
    await t.point(f.getByLabel("Has an IEP or IFSP", { exact: true }), { holdMs: 1500 });
    await t.point(f.getByText("Payor events that have occurred"), { holdMs: 2500 });

    const addGuardian = f.getByRole("button", { name: "Add guardian" });
    await center(addGuardian);
    await t.caption("Add each parent or guardian. Click Add guardian.", { wait: false });
    await t.click(addGuardian);
    await t.typeSlow(f.getByLabel("Name", { exact: true }), "Dana Testparent");
    await t.typeSlow(f.getByLabel("Relationship", { exact: true }), "mother");
    await t.caption(
      "Tick Legal custody and May sign when they apply. The custody answer in intake also counts.",
      { wait: false },
    );
    await t.click(f.getByLabel("Legal custody", { exact: true }));
    await t.click(f.getByLabel("May sign", { exact: true }));
    await t.pause(1500);

    const fictional = f.getByLabel(/This client is fictional/);
    await center(fictional);
    await t.caption("Confirm the client is fictional. Yoma won't save the client without this tick.", {
      wait: false,
    });
    await t.click(fictional);
    await t.pause(2500);
    const create = f.getByTestId("new-client-form-submit");
    await center(create);
    await t.caption("Then click Create client.", { wait: false });
    await t.click(create);
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.pause(800);

    // The client page
    await t.caption("This is the new client's page. Everything about this child starts here.");
    await t.point(page.getByRole("link", { name: "Intake" }));
    await t.caption(
      "These tabs open each part of the record: intake, assessments, goals, treatment plan and records.",
    );
    const clientPanel = page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Client" }) });
    await t.point(clientPanel);
    await t.caption(
      "Here are the child's details. Insurance and diagnoses are added next, on the Records page.",
    );
    const safety = page.getByRole("heading", { name: "Staff safety summary" });
    await t.point(safety);
    await t.caption(
      "Once the parent intake is filled in, safety notes like allergies or running away show here for staff.",
    );

    // The ⋯ menu
    const menu = page.getByRole("button", { name: "Actions for client" });
    await center(menu);
    await t.caption("Less common actions sit in the ⋯ menu next to the name. Only a BCBA sees this menu.", {
      wait: false,
    });
    await t.click(menu);
    await t.point(page.getByRole("menuitem", { name: "Client record export…" }));
    await t.caption("Client record export makes a copy of the whole record when a family asks for one.");
    await t.point(page.getByRole("menuitem", { name: "Mark inactive…" }));
    await t.caption(
      "Mark inactive is for a client who stops services, for example after moving to another provider.",
      {
        wait: false,
      },
    );
    await t.pause(1500);
    await t.click(page.getByRole("menuitem", { name: "Mark inactive…" }));

    const dialog = page.getByRole("dialog", { name: "Mark client inactive" });
    await dialog.waitFor();
    await t.point(dialog.locator("p.muted"));
    await t.caption(
      "Alerts and due dates stop for an inactive client. Nothing is deleted, and every record stays readable.",
    );
    await t.point(dialog.getByLabel("Inactive since"));
    await t.caption("The date starts as today. Change it if services ended earlier.");
    await t.caption("Choose the reason.", { wait: false });
    const reason = dialog.getByLabel("Reason");
    await t.point(reason, { holdMs: 300 });
    await reason.selectOption({ label: "Transferred to another provider" });
    await t.pause(1500);
    await t.point(dialog.getByLabel(/^Note/));
    await t.caption("You can add a short note. Leave out names, birth dates and member IDs.");
    await captionThenClick(
      t,
      "Click Mark inactive to save.",
      dialog.getByRole("button", { name: "Mark inactive" }),
    );
    const banner = page.getByTestId("inactive-banner");
    await banner.waitFor();
    await hideOutline(page);
    await t.caption("A banner now shows the date and reason on every page of this client.", { wait: false });
    await t.point(banner, { holdMs: 3000 });
    await t.caption(
      "Corrections, like insurance or intake, still save. New plans, sessions and goal data wait until reactivation.",
    );

    // The Inactive tab
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.caption("Inactive clients leave your caseload and the Active list. Let's find this one.", {
      wait: false,
    });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    await page.getByTestId("tab-inactive").waitFor();
    await t.pause(800);
    await t.caption("Open the Inactive tab.", { wait: false });
    await t.click(page.getByTestId("tab-inactive"));
    await page.waitForURL(/status=inactive/);
    await t.pause(600);
    const row = page.getByRole("row").filter({ hasText: "Delta Testchild" });
    await t.point(row);
    await t.caption("Here it is, with the date it became inactive and the reason.");

    // Reactivate
    await t.caption("If the family comes back, open the client.", { wait: false });
    await t.click(row.getByRole("link", { name: "Delta Testchild" }));
    await page.getByTestId("inactive-banner").waitFor();
    await t.pause(600);
    const menu2 = page.getByRole("button", { name: "Actions for client" });
    await t.caption("Open the ⋯ menu and choose Reactivate.", { wait: false });
    await t.click(menu2);
    await t.click(page.getByRole("menuitem", { name: "Reactivate" }));
    const re = page.getByRole("dialog", { name: "Reactivate client" });
    await re.waitFor();
    await t.point(re.locator("p").first());
    await t.caption("The client goes back on your caseload, and alerts and due dates return.");
    await captionThenClick(
      t,
      "The audit log keeps the full history. Click Reactivate client.",
      re.getByRole("button", { name: "Reactivate client" }),
    );
    await page.getByTestId("inactive-banner").waitFor({ state: "detached" });
    await hideOutline(page);
    await t.caption("The banner is gone. The client is active again, with every record still in place.", {
      wait: false,
    });
    await t.point(page.getByRole("heading", { level: 1 }), { holdMs: 3500 });

    await t.finish(
      "You can add a client, find your way around the client page, and mark a client inactive or active.",
    );
  },
});
