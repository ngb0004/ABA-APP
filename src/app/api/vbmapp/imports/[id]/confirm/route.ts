import { z } from "zod";
import { api, readJson } from "@/lib/server/api";
import { confirmImport } from "@/lib/services/vbmapp";

const Body = z.object({
  stripPhi: z.boolean(),
  /** Per workbook administration number already in use: replace it, or import it as a new one. */
  choices: z.record(z.string().regex(/^\d+$/), z.enum(["replace", "new", "skip"])).optional(),
});

export const POST = api<{ id: string }>(async (req, ctx, { id }) =>
  confirmImport(ctx, id, await readJson(req, Body)),
);
