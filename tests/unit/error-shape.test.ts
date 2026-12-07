import { describe, expect, it } from "vitest";
import { errorResponse, errorShape } from "@/lib/server/api";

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

describe("AI service errors", () => {
  const sdkError = (status: number) =>
    Object.assign(new Error("401 invalid x-api-key"), { status, headers: {} });

  it("explains a refused key instead of 'Something went wrong'", async () => {
    const res = errorResponse(sdkError(401));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/refused this app's access key/);
  });

  it("asks to retry when the service is busy", async () => {
    for (const s of [429, 529, 500]) {
      const res = errorResponse(sdkError(s));
      expect(res.status).toBe(503);
      expect((await res.json()).error).toMatch(/busy/);
    }
  });

  it("never echoes the service's own message", async () => {
    expect(JSON.stringify(await errorResponse(sdkError(400)).json())).not.toContain("x-api-key");
  });
});
