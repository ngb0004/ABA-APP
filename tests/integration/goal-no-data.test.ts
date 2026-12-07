import { describe, expect, it } from "vitest";
import { withOrg } from "@/lib/db";
import { goalsView } from "@/lib/services/goals";
import { addGoalFromTemplate } from "@/lib/services/misc";
import { createClient } from "@/lib/services/records";
import { AS_OF } from "../helpers/synthetic-eval";
import { ctxAs } from "../helpers/ctx";

const bcba = ctxAs("BCBA");

describe("a goal with no data yet", () => {
  it("reads 'no data yet' where its baseline goes, and lists it with the unresolved placeholders", async () => {
    const cid = (
      await createClient(
        bcba,
        {
          firstName: "Robin",
          lastName: "Nodata",
          dob: "2021-04-02",
          serviceAddress: { line1: "1 Fiction Ln", city: "Example City", state: "GA", zip: "30000" },
          guardians: [{ name: "Pat Testcase", relationship: "mother", legalCustody: true, canSign: true }],
          fictional: true,
        },
        AS_OF,
      )
    ).id;
    const template = await withOrg(bcba, (tx) =>
      tx.goalTemplate.findFirstOrThrow({ where: { rationaleText: { contains: "[X]%" } } }),
    );
    const goal = await addGoalFromTemplate(bcba, cid, template.id);
    expect(goal.rationale).toMatch(/\{\{goal\.1\.baseline_pct\}\}/);

    const v = await goalsView(bcba, cid, AS_OF);
    const g = v.goals.find((x) => x.id === goal.id)!;
    expect(g.rationaleHtml).not.toContain("[missing value]");
    expect(g.rationaleHtml).toContain("(no data yet)");
    expect(g.placeholders).toContain("baseline: no data yet");
  });
});
