import { practiceToday } from "./clock";
import type { Day } from "./dates";
import { DEFAULT_TIME_ZONE } from "./time-format";

/**
 * Uploaded filenames can carry a child's name, date of birth, or member ID ("Smith_Jane_DOB...
 * .xlsm"). They are never stored or logged: an upload is shown by a neutral name built from what
 * it is, its file type, and the upload day, e.g. "VB-MAPP workbook (.xlsm), uploaded 2026-11-07".
 * The day is the practice's today (src/lib/clock.ts), so it matches every other day on screen.
 * Assessment score files follow the same rule (storedImportName in services/assessment-imports.ts).
 */
export function neutralUploadName(
  kind: string,
  filename: string,
  uploadedOn: Day = practiceToday(DEFAULT_TIME_ZONE),
): string {
  const ext = (/\.([A-Za-z0-9]{1,5})$/.exec(filename)?.[1] ?? "").toLowerCase();
  return `${kind}${ext ? ` (.${ext})` : ""}, uploaded ${uploadedOn}`;
}
