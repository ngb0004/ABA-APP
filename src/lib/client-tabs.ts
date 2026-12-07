import type { Role } from "@prisma/client";
import { can, type Action } from "./permissions";

/**
 * The tabs at the top of every client page, in one place: their order, who sees each one, and
 * which tab a route belongs to. A tab is shown only to roles that may open its page.
 */
export type ClientTabKey =
  "overview" | "intake" | "assessments" | "goals" | "plans" | "records" | "requirements";

type TabDef = { key: ClientTabKey; label: string; path: string; needs: Action; testId?: string };

const TABS: readonly TabDef[] = [
  { key: "overview", label: "Overview", path: "", needs: "client:read", testId: "overview-link" },
  { key: "intake", label: "Intake", path: "/intake", needs: "intake:read", testId: "intake-link" },
  {
    key: "assessments",
    label: "Assessments",
    path: "/assessments",
    needs: "client:read",
    testId: "assessments-link",
  },
  { key: "goals", label: "Goals", path: "/goals", needs: "client:read", testId: "goals-link" },
  // RBTs work from the Goals page, not the plan (minimum necessary): no plan:read, no tab.
  { key: "plans", label: "Treatment plan", path: "/plans", needs: "plan:read", testId: "plans-link" },
  { key: "records", label: "Records", path: "/records", needs: "client:read", testId: "records-link" },
  {
    key: "requirements",
    label: "Payor requirements",
    path: "/requirements",
    needs: "payor:read",
    testId: "requirements-link",
  },
];

export type ClientTab = { key: ClientTabKey; label: string; href: string; testId?: string };

/** The tabs this role sees for a client, in display order. */
export function clientTabs(role: Role | null | undefined, clientId: string): ClientTab[] {
  return TABS.filter((t) => can(role, t.needs)).map((t) => ({
    key: t.key,
    label: t.label,
    href: `/clients/${clientId}${t.path}`,
    ...(t.testId ? { testId: t.testId } : {}),
  }));
}

/** Sub-pages that belong under another tab (VB-MAPP is one of the client's assessments). */
const SUBPAGE_TAB: Record<string, ClientTabKey> = {
  intake: "intake",
  assessments: "assessments",
  vbmapp: "assessments",
  goals: "goals",
  plans: "plans",
  records: "records",
  requirements: "requirements",
};

/**
 * The tab a route belongs to: /clients/<id>[/<page>], and a plan and its packet (/plans/<id>[/packet])
 * under "Treatment plan". Null for routes outside a client.
 */
export function clientTabForPath(pathname: string | null | undefined): ClientTabKey | null {
  const parts = (pathname ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean);
  if (parts[0] === "plans" && parts[1]) return "plans";
  if (parts[0] !== "clients" || !parts[1] || parts[1] === "new") return null;
  if (parts.length === 2) return "overview";
  return SUBPAGE_TAB[parts[2]!] ?? null;
}
