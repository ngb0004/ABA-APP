import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AUDITED_MODELS } from "@/lib/db";

/** Every Prisma model and the models its relation fields point at. */
function models(): Map<string, Set<string>> {
  const schema = readFileSync(path.resolve(__dirname, "../../prisma/schema.prisma"), "utf8");
  const out = new Map<string, Set<string>>();
  for (const m of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    const refs = new Set<string>();
    for (const line of m[2]!.split("\n")) {
      const f = line.trim().match(/^\w+\s+(\w+)\??\s+@relation\(/);
      if (f) refs.add(f[1]!);
    }
    out.set(m[1]!, refs);
  }
  return out;
}

describe("audited models (CLAUDE.md rule 4)", () => {
  it("every model that belongs to an audited client-data model is itself audited", () => {
    const all = models();
    for (const name of AUDITED_MODELS) expect(all.has(name), `${name} is a model`).toBe(true);
    const missing = [...all]
      .filter(([name, refs]) => !AUDITED_MODELS.has(name) && [...refs].some((r) => AUDITED_MODELS.has(r)))
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it("covers the ABLLS-R item scores", () => {
    expect(AUDITED_MODELS.has("AssessmentItemScore")).toBe(true);
  });
});
