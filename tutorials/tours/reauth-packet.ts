/**
 * Reauthorization packet and export. Signed in as the synthetic BCBA. Before the title card (trimmed
 * from the video), Bravo's reauth plan is created and every section but one is drafted and approved,
 * so the packet page has something real to check. On camera: the packet page, a payor letter, the
 * checklist and the pre-submission audit, export blocked by one unapproved section, the checklist's
 * "Go to section" link, approving it, exporting the PDF, marking the packet submitted, and
 * downloading a past export.
 */
import type { Locator, Page } from "playwright";
import { USERS } from "../auth";
import { defineTour } from "../tour";

/** The section left for the viewer to approve on camera. */
const LAST = "anticipated_schedule";

const DRAFTED = [
  "client_information",
  "diagnosis_and_referral",
  "biopsychosocial",
  "direct_observation",
  "assessment_results",
  "goal_summary",
  "behavior_intervention_plan",
  "behavior_reduction_goals",
  "caregiver_training_goals",
  "generalization_maintenance",
  "coordination_of_care",
  "transition_fade_plan",
  "discharge_criteria",
  "crisis_plan",
  "barriers_to_treatment",
  "medical_necessity",
  "service_recommendations",
  LAST,
];

async function call(page: Page, method: "POST" | "PUT", url: string, data: unknown = {}) {
  const res = await page.request.fetch(url, { method, data });
  if (!res.ok()) throw new Error(`Set-up step failed: ${method} ${url} -> ${res.status()}`);
  return res.json();
}

/** Marks every open review item in a section "Addressed", as the BCBA would after reading it. */
async function addressItems(page: Page, key: string) {
  const section = page.getByTestId(`section-${key}`);
  const rows = section.locator("tr").filter({ has: page.locator("input[type=radio]") });
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    if (!(await row.locator("input[type=radio]:checked").count())) {
      // Wait for each answer to be saved before the next: answers sent at the same moment can
      // overwrite each other on the server (reported as an app bug).
      const saved = page.waitForResponse(
        (r) => r.url().endsWith(`/sections/${key}/items`) && r.request().method() === "POST",
      );
      await row.getByLabel("Addressed").check();
      await saved;
      await row.locator("input[type=radio]:checked").first().waitFor({ state: "attached" });
    }
  }
}

/** Off camera: Bravo's reauth plan with every section approved except LAST. Returns the plan id. */
async function prepare(page: Page): Promise<string> {
  await page.goto("/clients");
  await page.getByRole("link", { name: "Bravo Testchild" }).click();
  await page.waitForURL(/\/clients\/[0-9a-f-]{36}$/);
  const clientId = page.url().split("/clients/")[1]!;
  const plan = await call(page, "POST", `/api/clients/${clientId}/plans`, { type: "reauth" });
  const planId = String(plan.planId);

  for (const k of DRAFTED) await call(page, "POST", `/api/plans/${planId}/sections/${k}/draft`);
  await call(page, "PUT", `/api/plans/${planId}/sections/signatures_attestation`, {
    content: "Signed by the supervising BCBA.",
  });
  const summary = [1, 2, 3, 4, 5, 7]
    .map((g) => `Goal ${g}: from {{goal.${g}.baseline_pct}} to {{goal.${g}.current_pct}}.`)
    .concat(["Goal 6: from {{goal.6.baseline_rate}} to {{goal.6.current_rate}}."])
    .join("\n");
  await call(page, "PUT", `/api/plans/${planId}/sections/skill_acquisition_goals`, { content: summary });

  // Goals: explain the flat goal, then approve each goal.
  await page.goto(`/clients/${clientId}/goals`);
  await page
    .locator("textarea[data-testid^=flat-explanation-]")
    .fill("Plateau after a curriculum change; added visual supports and increased trials.");
  await page
    .getByTestId(/^flat-save-status-/)
    .filter({ hasText: "Saved" })
    .waitFor();
  for (let g = 1; g <= 9; g++) {
    await page.getByTestId(`approve-goal-${g}`).click();
    await page.getByTestId(`approve-goal-${g}`).waitFor({ state: "detached" });
  }

  await page.goto(`/plans/${planId}`);
  page.on("dialog", (d) => void d.accept("Not requested for this authorization"));
  for (const k of ["group_goals", "school_plan", "telehealth_readiness"]) {
    await page.getByTestId(`section-${k}`).getByTestId(`na-button-${k}`).click();
    await page.getByTestId(`state-${k}`).filter({ hasText: "not applicable" }).waitFor();
  }
  for (const k of [
    ...DRAFTED.filter((x) => x !== LAST),
    "signatures_attestation",
    "skill_acquisition_goals",
  ]) {
    await addressItems(page, k);
    await page.getByTestId(`approve-${k}`).click();
    await page.getByTestId(`state-${k}`).filter({ hasText: "approved" }).waitFor();
  }
  return planId;
}

/** Scrolls an element to the middle of the screen, clear of the caption bar. */
async function center(loc: Locator) {
  await loc.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  await loc.page().waitForTimeout(800);
}

export default defineTour({
  key: "reauth-packet",
  as: USERS.bcba,
  start: "/clients",
  async run(t) {
    const page = t.page;
    // Set-up before the title card is trimmed from the video.
    const planId = await prepare(page);
    await t.begin();

    await t.caption("The packet is what you send the payor. Start on the client's page: click their name.", {
      wait: false,
    });
    await t.pause(2500);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.point(page.getByTestId("plans-link"));
    await t.caption("Open the Treatment plan tab, then open the plan you want to send.", { wait: false });
    await t.pause(1500);
    await t.click(page.getByTestId("plans-link"));
    await page.getByRole("heading", { name: "Treatment plan", level: 1 }).waitFor();
    const planLink = page.locator(`a[href="/plans/${planId}"]`).first();
    await center(planLink);
    await t.click(planLink);
    await page.getByText("22 of 23 sections approved").waitFor();
    await t.point(page.getByText("22 of 23 sections approved"));
    await t.caption(
      "This plan is nearly done. One section still needs approval. Click Reauthorization packet and export.",
      { wait: false },
    );
    await t.pause(2500);
    const toPacket = page.getByRole("link", { name: "Reauthorization packet and export" });
    await t.point(toPacket);
    await t.pause(2500);
    await t.click(toPacket);
    await page.getByTestId("packet-status").waitFor();

    await t.point(page.locator("p").filter({ hasText: "Hand-off status" }));
    await t.caption(
      "The hand-off status starts as draft. It turns to ready when you export, then submitted when you send it.",
    );

    // Payor letter
    await t.point(page.getByRole("heading", { name: "Payor letters" }));
    await t.caption("First, add the payor's last letter. It often lists what this new request must include.");
    const samples = page.getByTestId("sample-letters");
    await t.point(samples.locator("select"));
    await t.caption(
      "You'd upload the letter here. For practice, load the fictional sample letter from Cigna.",
      {
        wait: false,
      },
    );
    await samples.locator("select").selectOption("client2_cigna_approval.txt");
    await t.pause(2500);
    await t.click(samples.getByRole("button", { name: "Load sample" }));
    const review = page.getByTestId("letter-review");
    await review.waitFor();
    await center(review.locator("table"));
    await t.point(review.locator("table"));
    await t.caption(
      "Yoma reads the letter for you. It keeps a value only if it finds the exact words in the letter.",
    );
    await center(review.getByTestId("confirm-letter"));
    await t.point(review.locator("textarea"));
    await t.caption("Check the values and the requirements, and fix anything that's wrong.");
    await t.point(review.getByTestId("confirm-letter"));
    await t.caption(
      "When it reads right, click Confirm letter details. Nothing from a letter counts until you confirm it.",
      { wait: false },
    );
    await t.pause(4000);
    await t.click(review.getByTestId("confirm-letter"));
    await review.getByText("confirmed by BCBA").waitFor();

    // Checklist
    const req = page.getByText("Letter requirement: A transition and fade plan tied to each goal");
    await center(page.getByRole("heading", { name: "Checklist" }));
    await t.point(page.getByRole("heading", { name: "Checklist" }));
    await t.caption(
      "The checklist shows everything the packet needs: the plan, graphs, attachments, and the payor's rules.",
    );
    await center(req);
    await t.point(req);
    await t.caption("The letter's requirements now appear here too, so nothing it asked for gets missed.");
    const manual = page
      .locator("tr")
      .filter({ hasText: "ASD diagnosis by independently licensed clinician" });
    await t.point(manual.locator("td").nth(1));
    await t.caption("Items marked manual check are for you to confirm yourself. Tick Done once you have.", {
      wait: false,
    });
    await t.pause(3500);
    await t.click(manual.locator("input[type=checkbox]"));
    await t.pause(800);

    // Export blocked + audit
    const blocked = page.getByTestId("export-blocked");
    await center(blocked);
    await t.point(blocked);
    await t.caption("Export is blocked for now: one section isn't approved, and one audit check fails.");
    await t.point(page.getByTestId("export-pdf"));
    await t.caption("So the Export button stays off until nothing blocks it.");
    const audit = page.getByTestId("audit-panel");
    await center(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.point(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.caption("The pre-submission audit checks the whole packet before it goes out.");
    await t.point(audit.locator("tr").filter({ hasText: "not approved" }).first());
    await t.caption("A red fail blocks export. Here, it's the section that still needs approval.");
    await t.point(audit.locator("tr").filter({ hasText: "Graphs" }).first());
    await t.caption("Yellow warnings never block. Read each one, and fix or explain it if it matters.");
    await t.caption(
      "Many warnings come from payor rules no one has checked against the source yet. So Yoma warns instead of blocking.",
    );

    // The checklist links straight to the section that needs approval
    const planRow = page.locator("tr", { hasText: "Treatment plan (all sections approved)" });
    const goToSection = planRow.getByTestId("checklist-go-plan_sections");
    await center(planRow);
    await t.point(goToSection);
    await t.caption(
      "Many checklist lines link to where you fix them. Click Go to section to jump to the one that needs you.",
      { wait: false },
    );
    await t.pause(4500);
    await t.click(goToSection);
    await page.waitForURL(new RegExp(`/plans/${planId}#section-${LAST}$`));
    const section = page.getByTestId(`section-${LAST}`);
    await section.waitFor();
    await t.pause(600);
    await t.point(page.getByTestId(`state-${LAST}`));
    await t.caption("The plan opens right at that section. It's still a draft, so read it through first.");
    const sourced = section.locator("a.sourced").filter({ hasText: /[0-9]/ }).first();
    await t.point(sourced);
    await t.caption("Each underlined number comes from your data. Click one to open its source.", {
      wait: false,
    });
    await t.pause(3000);
    await t.click(sourced);
    await page.waitForURL(/\/clients\/[0-9a-f-]{36}#authorization$/);
    const authPanel = page.locator("#authorization");
    await authPanel.waitFor();
    const row97153 = authPanel.locator("tbody tr").filter({ hasText: "97153" }).first();
    await center(row97153);
    await t.point(row97153);
    await t.caption(
      "This one comes from the current authorization: the approved units for 97153, shown as hours.",
    );
    await t.caption("The AI never makes up a figure. Now go back to the plan.", { wait: false });
    await t.pause(1500);
    await page.goBack();
    await section.waitFor();
    await t.pause(600);
    await t.caption("Mark each required item, then click Approve this section.", { wait: false });
    await center(section);
    const labels = section.locator("label").filter({ hasText: "Addressed" });
    const n = await labels.count();
    for (let i = 0; i < n; i++) {
      if (await labels.nth(i).locator("input:checked").count()) continue;
      await t.click(labels.nth(i));
      await t.pause(600);
    }
    await t.click(section.getByTestId(`approve-${LAST}`));
    await page.getByTestId(`state-${LAST}`).filter({ hasText: "approved" }).waitFor();
    await t.point(page.getByTestId(`state-${LAST}`));
    await t.caption("The section is approved. Now every section in the plan is done.");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(900);
    const backToPacket = page.getByRole("link", { name: "Reauthorization packet and export" });
    await t.point(backToPacket);
    await t.caption("Go back to the packet: click Reauthorization packet and export.", { wait: false });
    await t.pause(2800);
    await t.click(backToPacket);
    await page.getByTestId("packet-status").waitFor();

    // Confirm the remaining checklist items, the letter's requests included, before exporting
    const tickable = page.locator("tr").filter({ has: page.locator("input[type=checkbox]") });
    const letterRows = tickable.filter({ hasText: "Letter requirement:" });
    const outcomeRows = tickable.filter({ hasText: "Outcome measures (manual check)" });
    await center(outcomeRows.first());
    await t.point(outcomeRows.first().locator("td").nth(1));
    await t.caption(
      "Before you export, tick each remaining item once you've checked it, the letter's requests too.",
      { wait: false },
    );
    await t.pause(1500);
    const tickAll = async (rows: Locator) => {
      const count = await rows.count();
      for (let i = 0; i < count; i++) {
        const box = rows.nth(i).locator("input[type=checkbox]");
        if (await box.isChecked()) continue;
        await t.click(box);
        await t.pause(150);
      }
    };
    await tickAll(outcomeRows);
    await center(letterRows.first());
    await t.caption(
      "These ticks are your own record that the packet covers each one. Yoma saves each tick as you go.",
      { wait: false },
    );
    await tickAll(letterRows);
    const deadline = page.locator("tr").filter({ hasText: "Letter deadline:" });
    await center(deadline);
    await t.point(deadline.locator("td").nth(1));
    // The deadline row is a reminder: its Done box does not stay ticked (reported as an app bug).
    await t.caption("The letter's deadline is listed too, as a reminder. Send the packet before that date.");

    // The audit no longer blocks
    const audit2 = page.getByTestId("audit-panel");
    await center(audit2.getByRole("heading", { name: "Pre-submission audit" }));
    await t.point(audit2.locator(".badge.fail").first());
    await t.caption(
      "The audit now shows 0 blocking checks. The warnings are still worth reading, but they don't stop export.",
    );

    // Export
    const exportPanel = page.getByRole("heading", { name: "Export" });
    await center(exportPanel);
    await t.point(page.getByText("All sections approved and the pre-submission audit passes."));
    await t.caption(
      "Now nothing blocks. Click Export packet PDF, and Yoma builds the packet and saves it for you.",
      {
        wait: false,
      },
    );
    await t.pause(1800);
    await t.point(page.getByTestId("export-pdf"));
    await t.pause(2200);
    const download = page.waitForEvent("download", { timeout: 120_000 });
    await t.click(page.getByTestId("export-pdf"));
    await download;
    await page.reload();
    await page.getByTestId("export-versions").waitFor();
    await t.pause(500);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(800);
    await t.point(page.locator("p").filter({ hasText: "Hand-off status" }));
    await t.caption(
      "The status is now ready. The PDF holds the plan, the goal graphs, the attachments, and a list of sources.",
    );
    const versions = page.getByTestId("export-versions");
    await center(versions);
    await t.point(versions.locator("tbody tr").first());
    await t.caption(
      "Each export is kept here with a fingerprint, so you can always show exactly what was sent.",
    );
    await t.point(page.getByTestId("mark-submitted"));
    await t.caption("Send the PDF the way the payor asks. Then click Mark submitted.", { wait: false });
    await t.pause(3000);
    await t.click(page.getByTestId("mark-submitted"));
    await page.getByTestId("packet-status").filter({ hasText: "submitted" }).waitFor();
    await center(versions);
    await t.point(
      versions
        .locator("tbody tr")
        .filter({ has: page.locator(".badge.ok") })
        .first(),
    );
    await t.caption("The packet is now marked submitted, and the export you sent is labeled.");
    await t.point(versions.getByTestId("download-export").first());
    await t.caption("Need it again later? Click Download next to any past export.", { wait: false });
    await t.pause(2500);
    const again = page.waitForEvent("download", { timeout: 60_000 });
    await t.click(versions.getByTestId("download-export").first());
    await again;
    await t.pause(1000);

    await t.finish(
      "You can check a packet, clear what blocks it, export the PDF, and record that it was sent.",
    );
  },
});
