/**
 * Reauthorization packet and export. Signed in as the synthetic BCBA. Before the title card (trimmed
 * from the video), Bravo's reauth plan is created and every section but one is drafted and approved,
 * so the packet page has something real to check. On camera: the packet page, a payor letter, the
 * checklist and the pre-submission audit, export blocked by one unapproved section, approving it,
 * exporting the PDF, marking the packet submitted, and downloading a past export.
 */
import type { Locator, Page } from "playwright";
import { USERS } from "../auth";
import { defineTour, type Tour } from "../tour";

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
      await row.getByLabel("Addressed").check();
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

/**
 * Outlines an element, with the pointer resting just below its left edge so the value being explained
 * stays readable (t.point() puts the pointer on top of the element).
 */
async function pointBelow(t: Tour, loc: Locator) {
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  if (!box) return;
  const inner = t as unknown as {
    state: { cursor: { x: number; y: number } | null };
    render(): Promise<void>;
  };
  const x = Math.round(box.x + 10);
  const y = Math.round(box.y + box.height + 24);
  inner.state.cursor = { x, y };
  await inner.render();
  await t.page.mouse.move(x, y, { steps: 12 });
  await t.pause(650);
  await t.page.evaluate(
    (b) => (window as { __tourHighlight?: (b: unknown) => void }).__tourHighlight?.(b),
    box,
  );
  await t.pause(700);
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

    await t.caption("The packet is what you send the payor. Start from the client: click their name.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(page.getByRole("link", { name: "Bravo Testchild" }));
    await page.getByRole("heading", { level: 1 }).waitFor();
    await t.caption("Treatment plans have their own tab at the top of the client page.", { wait: false });
    await t.click(page.getByTestId("plans-link"));
    await page.getByRole("heading", { name: "Treatment plan", level: 1 }).waitFor();
    const planLink = page.locator(`a[href="/plans/${planId}"]`).first();
    await center(planLink);
    await t.caption("Open the plan.", { wait: false });
    await t.pause(2000);
    await t.click(planLink);
    await page.getByText("22 of 23 sections approved").waitFor();
    await t.point(page.getByText("22 of 23 sections approved"));
    await t.caption("This plan is almost done: one section still needs your approval.");
    await t.caption("Click Reauthorization packet and export to see what the payor will get.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(page.getByRole("link", { name: "Reauthorization packet and export" }));
    await page.getByTestId("packet-status").waitFor();

    await t.point(page.locator("p").filter({ hasText: "Hand-off status" }));
    await t.caption(
      "The hand-off status starts as draft. It changes to ready when you export, then submitted.",
    );

    // Payor letter
    await t.point(page.getByRole("heading", { name: "Payor letters" }));
    await t.caption("First, add the payor's last letter. It often lists what this request must include.");
    const samples = page.getByTestId("sample-letters");
    await t.caption("Upload the letter, or here, load a fictional sample letter from Cigna.", {
      wait: false,
    });
    await t.point(samples.locator("select"));
    await samples.locator("select").selectOption("client2_cigna_approval.txt");
    await t.pause(1200);
    await t.click(samples.getByRole("button", { name: "Load sample" }));
    const review = page.getByTestId("letter-review");
    await review.waitFor();
    await center(review.locator("table"));
    await t.point(review.locator("table"));
    await t.caption(
      "Yoma reads the letter. Each value is kept only if its exact quote is found in the letter.",
    );
    await center(review.getByTestId("confirm-letter"));
    await t.point(review.locator("textarea"));
    await t.caption("Check the values and the requirements, and edit anything that is wrong.");
    await t.caption(
      "When it reads right, click Confirm letter details. Nothing from a letter counts until you do.",
      {
        wait: false,
      },
    );
    await t.pause(2000);
    await t.click(review.getByTestId("confirm-letter"));
    await review.getByText("confirmed by BCBA").waitFor();

    // Checklist
    const req = page.getByText("Letter requirement: A transition and fade plan tied to each goal");
    await center(page.getByRole("heading", { name: "Checklist" }));
    await t.point(page.getByRole("heading", { name: "Checklist" }));
    await t.caption(
      "The checklist lists everything the packet needs: plan, graphs, attachments and payor rules.",
    );
    await center(req);
    await t.point(req);
    await t.caption("The letter's requirements now appear here too, so nothing it asked for is missed.");
    const manual = page
      .locator("tr")
      .filter({ hasText: "ASD diagnosis by independently licensed clinician" });
    await t.point(manual.locator("td").nth(1));
    await t.caption("Items marked manual check are for you to confirm yourself. Tick Done once you have.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(manual.locator("input[type=checkbox]"));
    await t.pause(800);

    // Export blocked + audit
    const blocked = page.getByTestId("export-blocked");
    await center(blocked);
    await t.point(blocked);
    await t.caption("Export is blocked for now: one section isn't approved, and one audit check is failing.");
    await t.point(page.getByTestId("export-pdf"));
    await t.caption("The Export button can't be clicked until every section is approved and nothing blocks.");
    const audit = page.getByTestId("audit-panel");
    await center(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.point(audit.getByRole("heading", { name: "Pre-submission audit" }));
    await t.caption("The pre-submission audit checks the whole packet before it goes out.");
    await t.point(audit.locator("tr").filter({ hasText: "not approved" }).first());
    await t.caption("A red fail blocks export. Here, it is the section that still needs approval.");
    await t.point(audit.locator("tr").filter({ hasText: "Graphs" }).first());
    await t.caption("Yellow warnings never block. Read each one, and fix or explain it if it matters.");
    await t.caption(
      "Many warnings come from payor rules no one has verified yet, so Yoma warns instead of blocking.",
    );

    // Approve the last section
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(800);
    const backToPlan = page.getByRole("link", { name: "← Plan" });
    await t.point(backToPlan);
    await t.caption("To approve the last section, go back to the plan: click Plan at the top.", {
      wait: false,
    });
    await t.pause(2200);
    await t.click(backToPlan);
    await page.waitForURL(new RegExp(`/plans/${planId}$`));
    const section = page.getByTestId(`section-${LAST}`);
    await section.waitFor();
    await t.caption("Scroll down to the section that is still a draft.", { wait: false });
    await center(section);
    await t.point(page.getByTestId(`state-${LAST}`));
    await t.pause(1200);
    const sourced = section.locator("a.sourced").filter({ hasText: /[0-9]/ }).first();
    await pointBelow(t, sourced);
    await t.caption(
      "Every number links to where it came from in your data. The AI never makes up a figure.",
      {
        wait: false,
      },
    );
    await t.pause(2500);
    await pointBelow(t, sourced);
    await t.pause(1500);
    await t.caption("Click a number to see its source.", { wait: false });
    await t.pause(1600);
    await t.click(sourced);
    const authCard = page.locator("#authorization");
    await authCard.waitFor();
    await t.caption("It opens the record it came from, here the client's current authorization.", {
      wait: false,
    });
    await center(authCard.locator("tr").filter({ hasText: "97153" }).first());
    await t.point(authCard.getByRole("heading").first());
    await t.pause(1500);
    await pointBelow(t, authCard.locator("tr").filter({ hasText: "97153" }).first());
    await t.caption("The weekly hours come from the units approved per week. Four units make one hour.");
    await t.caption("Then go back to the plan: it is on the client's Treatment plan tab.", {
      wait: false,
    });
    await t.click(page.getByTestId("plans-link"));
    const planLinkAgain = page.locator(`a[href="/plans/${planId}"]`).first();
    await center(planLinkAgain);
    await t.pause(1500);
    await t.click(planLinkAgain);
    await section.waitFor();
    await t.caption("Read it, mark each required item, then approve it. You approve each section yourself.", {
      wait: false,
    });
    await center(section);
    await t.point(page.getByTestId(`state-${LAST}`));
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
    await t.caption("The section is approved.");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
    await t.pause(900);
    const toPacket = page.getByRole("link", { name: "Reauthorization packet and export" });
    await t.point(toPacket);
    await t.caption("Now go back to the packet: click Reauthorization packet and export.", { wait: false });
    await t.pause(2200);
    await t.click(toPacket);
    await page.getByTestId("packet-status").waitFor();

    // Export
    await t.caption("All sections are approved and nothing blocks, so export is open.", { wait: false });
    const exportPanel = page.getByRole("heading", { name: "Export" });
    await center(exportPanel);
    await t.point(page.getByText("All sections approved and the pre-submission audit passes."));
    await t.pause(1500);
    await t.caption("Click Export packet PDF. Yoma builds the packet and downloads it to your computer.", {
      wait: false,
    });
    await t.pause(2000);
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
      "The status is now ready. The PDF holds the plan, goal graphs, attachments and a list of sources.",
    );
    const versions = page.getByTestId("export-versions");
    await center(versions);
    await t.point(versions.locator("tbody tr").first());
    await t.caption("Each export is kept here with a fingerprint, so you can prove what was sent.");
    await t.point(page.getByTestId("mark-submitted"));
    await t.caption("Send the PDF to the payor the way their rules say. Then click Mark submitted.", {
      wait: false,
    });
    await t.pause(2000);
    await t.click(page.getByTestId("mark-submitted"));
    await page.getByTestId("packet-status").filter({ hasText: "submitted" }).waitFor();
    await center(versions);
    await t.point(
      versions
        .locator("tbody tr")
        .filter({ has: page.locator(".badge.ok") })
        .first(),
    );
    await t.caption("The packet is marked submitted, and the export you sent is labeled.");
    await t.caption("Need it again later? Click Download next to any past export.", { wait: false });
    await t.pause(2000);
    const again = page.waitForEvent("download", { timeout: 60_000 });
    await t.click(versions.getByTestId("download-export").first());
    await again;
    await t.pause(1000);

    await t.finish(
      "You can check a packet, clear what blocks it, export the PDF and record that it was submitted.",
    );
  },
});
