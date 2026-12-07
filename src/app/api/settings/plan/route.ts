import { api } from "@/lib/server/api";
import { requestUpgrade } from "@/lib/services/practice-plan";

/**
 * "Upgrade to Organization" on a Solo practice. Changes the plan only where this deployment allows
 * self-serve upgrades (PLAN_UPGRADE); otherwise answers "contact us". No downgrade from the UI.
 */
export const POST = api(async (_req, ctx) => requestUpgrade(ctx));
