import { api, readJson } from "@/lib/server/api";
import { CelebrationsPreferenceSchema, setCelebrationsPreference } from "@/lib/services/celebrations";

/** The signed-in person's own preferences (any role); only their own user row changes. */
export const PUT = api(async (req, ctx) =>
  setCelebrationsPreference(ctx, await readJson(req, CelebrationsPreferenceSchema)),
);
