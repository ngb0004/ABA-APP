import { MAX_SESSION_FILE_BYTES } from "@/lib/imports/session-file";
import { api, readUpload } from "@/lib/server/api";
import { practiceAsOf } from "@/lib/server/as-of";
import { commitSessionImport, parseImportOptions } from "@/lib/services/session-imports";

export const runtime = "nodejs";

/** Imports the checked rows in one transaction (the same file and confirmed options as the preview). */
export const POST = api(async (req, ctx) => {
  const { filename, data, fields } = await readUpload(req, MAX_SESSION_FILE_BYTES, ["options"]);
  return commitSessionImport(
    ctx,
    { filename, data },
    parseImportOptions(fields.options),
    await practiceAsOf(ctx),
  );
});
