import { MAX_SESSION_FILE_BYTES } from "@/lib/imports/session-file";
import { api, readUpload } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { parseImportOptions, previewSessionImport } from "@/lib/services/session-imports";

export const runtime = "nodejs";

/** The file (sent again at each step, never stored) and the options confirmed so far. */
export const POST = api(async (req, ctx) => {
  const { filename, data, fields } = await readUpload(req, MAX_SESSION_FILE_BYTES, ["options"]);
  return previewSessionImport(
    ctx,
    { filename, data },
    parseImportOptions(fields.options),
    await practiceAsOf(ctx),
  );
});
