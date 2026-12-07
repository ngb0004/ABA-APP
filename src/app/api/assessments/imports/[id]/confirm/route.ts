import { api, readJson } from "@/lib/server/api";
import { ConfirmImportSchema, confirmAssessmentImport } from "@/lib/services/assessment-imports";
import { ConfirmGridSchema } from "@/lib/services/ablls-imports";

/** An ABLLS-R skills grid is confirmed per administration; the service checks the body fits the import. */
const ConfirmBody = {
  parse: (x: unknown) =>
    x && typeof x === "object" && "administrations" in x
      ? ConfirmGridSchema.parse(x)
      : ConfirmImportSchema.parse(x),
};

export const POST = api<{ id: string }>(async (req, ctx, { id }) =>
  confirmAssessmentImport(ctx, id, await readJson(req, ConfirmBody)),
);
