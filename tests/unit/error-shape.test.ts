import { describe, expect, it } from "vitest";
import { errorShape } from "@/lib/server/api";

describe("errorShape", () => {
  it("keeps the structure of an unhandled error and never its message", () => {
    const e = Object.assign(new Error('Value "Jane Doe" violates column "createdOn"'), {
      name: "PrismaClientKnownRequestError",
      code: "P2011",
      meta: { modelName: "Plan", column: "createdOn", target: ["org_id", "id"], cause: "Jane Doe" },
    });
    const req = new Request(
      "http://x/api/plans/0b5e8a5e-1c1f-4d2b-9c55-1d6a2f3b4c5d/sections/client_information/draft",
      {
        method: "POST",
      },
    );
    const s = errorShape(e, req);
    expect(s).toMatchObject({
      name: "PrismaClientKnownRequestError",
      code: "P2011",
      modelName: "Plan",
      column: "createdOn",
      target: ["org_id", "id"],
      route: "POST /api/plans/:id/sections/client_information/draft",
    });
    expect(JSON.stringify(s)).not.toContain("Jane");
  });

  it("records an upstream API status", () => {
    expect(errorShape(Object.assign(new Error("x"), { status: 529 })).upstreamStatus).toBe(529);
  });
});
