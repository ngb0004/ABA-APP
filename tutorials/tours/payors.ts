/**
 * Payor rules and client requirements: the Payor rules page (rules by state and plan type, verified
 * and unverified), one client's Payor rules box and Payor requirements page, due dates set 30 days
 * before the authorization ends, and recording a benefits check on Records.
 */
import type { Locator } from "playwright";
import { USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

/** Scrolls an element to the middle of the screen (clear of the caption bar), then points at it. */
async function show(t: Tour, target: Locator, holdMs = 300) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await t.pause(700);
  await t.point(target, { holdMs });
}

/**
 * Outlines an element but parks the pointer just to its left, so the pointer does not cover the
 * words the caption is talking about. The marker is an empty, invisible span used only as a spot
 * for the pointer; it is removed again by the next page load.
 */
async function showBeside(t: Tour, target: Locator) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await t.pause(700);
  const box = await target.boundingBox();
  if (!box) throw new Error("showBeside(): element is not visible");
  await t.page.evaluate(
    ({ x, y }) => {
      document.querySelector("[data-tour-mark]")?.remove();
      const m = document.createElement("span");
      m.setAttribute("data-tour-mark", "");
      m.setAttribute("aria-hidden", "true");
      Object.assign(m.style, {
        position: "absolute",
        left: `${x + window.scrollX}px`,
        top: `${y + window.scrollY}px`,
        width: "2px",
        height: "2px",
        pointerEvents: "none",
      });
      document.body.appendChild(m);
    },
    { x: box.x - 26, y: box.y + 10 },
  );
  await t.point(t.page.locator("[data-tour-mark]"), { holdMs: 0 });
  await outline(t, target);
}

/** Draws the outline around an element without moving the pointer. */
async function outline(t: Tour, target: Locator) {
  const box = await target.boundingBox();
  if (!box) return;
  await t.page.evaluate(
    (b) => (window as unknown as { __tourHighlight?: (b: unknown) => void }).__tourHighlight?.(b),
    box,
  );
  await t.pause(400);
}

export default defineTour({
  key: "payors",
  as: USERS.bcba,
  start: "/payors",
  async run(t) {
    const page = t.page;
    await t.begin();

    await t.caption("Payor rules lists what each insurance company asks for in an authorization request.");
    await t.point(page.getByTestId("payor-intro"), { holdMs: 300 });
    await t.caption(
      "Each rule shows where it came from: usually the payor's own document, sometimes a weaker source such as a practice checklist.",
    );
    await t.point(page.locator(".badge.unverified").first(), { holdMs: 300 });
    await t.caption("Unverified means no one has checked the rule against the latest document yet.");
    await t.caption("An unverified rule only ever warns you. It never stops you from finishing your work.");

    await t.point(page.getByTestId("state-filter"), { holdMs: 300 });
    await t.caption(
      "Rules are grouped by state. You see the states your practice serves, plus payors found in all states.",
    );
    await t.point(page.getByTestId("show-every-state"));
    await t.caption("Click Show every state if you need a payor from somewhere else.");

    await t.caption("Not sure what a label means? Open this box for a plain explanation.", { wait: false });
    await t.click(page.getByTestId("payor-legend").locator("summary"));
    await t.caption(
      "It also explains how strong each kind of source is, from an official document down to a checklist.",
    );
    await t.click(page.getByTestId("payor-legend").locator("summary"));

    const georgia = page.locator('section[data-state-group="GA"] h2');
    await show(t, georgia);
    await t.caption(
      "Each insurer is listed under its state, with its plan type, such as Medicaid or Commercial.",
    );
    const amerigroup = page.locator('details[data-payor="amerigroup"] > summary');
    await t.caption("Click an insurer to see its rules.", { wait: false });
    await t.click(amerigroup);
    const firstRule = page.locator('details[data-payor="amerigroup"] tr[data-rule]').first();
    await show(t, firstRule.locator("td").first());
    await t.caption("Each row is one rule: what the payor asks for, and the details of the request.");
    await t.point(firstRule.locator("td").nth(2).locator(".badge").first());
    await t.caption("Next to it is the document and section it came from, and whether it has been verified.");
    const menu = firstRule.getByRole("button", { name: /^Actions for/ });
    await t.caption("If a rule doesn't match a letter or a denial you received, open this menu.", {
      wait: false,
    });
    await t.click(menu);
    await t.point(page.getByRole("menuitem", { name: "Report a problem" }));
    await t.caption("Choose Report a problem, and Yoma's reviewers will check the rule again.");
    await page.keyboard.press("Escape");
    await t.pause(600);

    await t.caption("Now let's see what these rules mean for one client. Open Clients.", { wait: false });
    const nav = page.getByRole("complementary", { name: "Main menu" });
    await t.click(nav.getByRole("link", { name: "Clients" }));
    const charlie = page.getByRole("link", { name: "Charlie Testchild" });
    await t.point(charlie, { holdMs: 300 });
    await t.caption("Click the client's name. Here we open Charlie Testchild.", { wait: false });
    await t.pause(1800);
    await t.click(charlie);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.point(page.getByRole("heading", { level: 1 }));
    await t.caption("This is Charlie's page. Scroll down to the Payor rules box.");

    const rulesBox = page.getByTestId("client-payor-rules");
    await show(t, rulesBox.locator(":scope > summary"));
    await t.caption("The Payor rules box counts the results for this client.");
    await showBeside(t, rulesBox.locator(":scope > summary .badge").first());
    await t.caption("These rules are all unverified, so every result shows as warn instead of pass or fail.");
    await t.caption("Click the box to open the list and see each result.", { wait: false });
    await t.click(rulesBox.locator(":scope > summary"));
    await t.pause(1200);
    const failRow = rulesBox.locator("tbody tr").filter({ hasText: "would fail" }).first();
    await showBeside(t, failRow.locator("td").first());
    await t.caption(
      "Under warn it says whether the client would pass or fail if the rule were confirmed. This one would fail.",
    );
    await showBeside(t, failRow.getByText("(secondary source)").filter({ visible: true }).first());
    await t.caption(
      "Each result names its source. This rule comes from a practice checklist, a secondary source, so it only warns.",
    );
    await t.click(rulesBox.locator(":scope > summary"));

    await t.caption("For the full picture, click Payor requirements.", { wait: false });
    await t.click(page.getByTestId("requirements-link"));
    await page.getByRole("heading", { name: "Payor requirements" }).waitFor();
    const primary = page.getByTestId("requirements-insurance").first();
    await t.point(primary.locator("h2"));
    await t.caption("This page lists each of the client's insurers, starting with the primary one.");
    await t.point(primary.getByTestId("requirements-plan-type"));
    await t.caption("Yoma uses the plan type and state to show only the rules that apply to this client.");

    const status = primary.getByTestId("requirement-status").first();
    await show(t, status.locator("xpath=ancestor::tr"));
    await t.caption(
      "Each requirement shows where it stands today: met, missing, or a manual check for you to do.",
    );

    const due = primary.getByTestId("requirement-schedule").filter({ hasText: "30 days before" }).first();
    // Make this one line larger on screen so it can be read in the video (display only).
    await due.evaluate((el) => ((el as HTMLElement).style.zoom = "1.3"));
    await showBeside(t, due);
    await t.caption(
      "Due dates are set 30 days before the authorization ends, so there's time to finish before you submit.",
    );
    await outline(t, due);
    await t.caption("Here, a measure is overdue. Yoma also shows this as an alert on the client's page.");
    await outline(t, due);
    await t.caption("A BCBA can change how many days ahead things are due in Settings.");
    await due.evaluate((el) => ((el as HTMLElement).style.zoom = ""));

    const secondary = page.getByTestId("requirements-insurance").nth(1);
    await show(t, secondary.getByTestId("benefits-history"));
    await t.caption(
      "The secondary insurer has no benefits check yet. A benefits check is your call or portal visit to the payor.",
    );
    await t.caption("You record benefits checks on the client's Records page.", { wait: false });
    await t.click(page.locator("main").getByRole("link", { name: "Records" }).first());

    const ins = page.getByTestId("records-insurance");
    await show(t, ins);
    await t.caption("Each insurance has a menu. Open it for the secondary insurer.", { wait: false });
    await t.click(ins.getByRole("button", { name: "Actions for insurance" }).nth(1));
    await t.click(ins.getByRole("menuitem", { name: "Record benefits check" }));
    const form = page.getByTestId("benefits-check-form");
    await form.waitFor();
    await t.caption("Fill in what the payor told you. The date is filled in for you.", { wait: false });
    const pick = async (label: string, option: string) => {
      const field = form.getByLabel(label, { exact: true });
      await t.point(field, { holdMs: 200 });
      await field.selectOption({ label: option });
      await t.pause(900);
    };
    await pick("How", "Payor portal");
    await t.caption("Add the call or portal reference number, so you can prove the check later.", {
      wait: false,
    });
    await t.typeSlow(form.getByLabel("Reference number", { exact: true }), "SYN-REF-C3-0002");
    await t.pause(800);
    await pick("ABA covered", "Yes");
    await t.caption("Note whether prior authorization is needed, and how the plan is funded.", {
      wait: false,
    });
    await pick("Prior authorization required", "Yes");
    await pick("Plan funding", "Self-funded employer (ERISA)");
    await t.pause(1500);
    await t.caption("Click Save benefits check.", { wait: false });
    await t.click(form.getByTestId("benefits-check-form-submit"));
    await ins.getByTestId("benefits-checked").nth(1).filter({ hasText: "Benefits last checked" }).waitFor();
    await t.point(ins.getByTestId("benefits-checked").nth(1));
    await t.caption(
      "The check is saved and dated, so anyone on the team can see when benefits were last confirmed.",
    );

    await t.caption("Back on Payor requirements, the new check is listed for that insurer.", { wait: false });
    await t.click(page.getByTestId("requirements-link-records"));
    await page.getByRole("heading", { name: "Payor requirements" }).waitFor();
    await show(t, page.getByTestId("requirements-insurance").nth(1).getByTestId("benefits-history"));
    await t.caption(
      "Check this page before each authorization request, so nothing the payor asks for is missed.",
    );

    const recap =
      "You can look up payor rules, see what a client's insurer requires, and record a benefits check.";
    await t.finish(recap);
  },
});
