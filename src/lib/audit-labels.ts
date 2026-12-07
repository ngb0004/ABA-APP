/**
 * Plain-language names for the audit log page: actions ("ai:call" → "AI call") and the kinds of
 * record they touched ("PlanSection" → "Plan section"). The raw values stay in the page's tooltips.
 */

const ACTIONS: Record<string, string> = {
  "ai:call": "AI call",
  "ai:privacy_blocked": "AI call blocked for privacy",
  "access:denied": "Access denied",
  "auth:login": "Signed in",
  "auth:login_failed": "Sign-in failed",
  "auth:logout": "Signed out",
  "auth:idle_timeout": "Signed out after inactivity",
  "auth:lockout": "Account locked",
  "auth:mfa_enroll_start": "MFA setup started",
  "auth:mfa_enrolled": "MFA set up",
  "auth:password_ok": "Password accepted",
  "auth:rate_limited": "Sign-in rate limited",
  "intake:save": "Intake saved",
  "intake:submit": "Intake submitted",
  "vbmapp:confirm": "VB-MAPP import confirmed",
  "vbmapp:discard": "VB-MAPP import discarded",
  "read:raw": "Record read (direct query)",
};

/** Words written in capitals (or otherwise) wherever they appear in a label. */
const WORDS: Record<string, string> = {
  ai: "AI",
  mfa: "MFA",
  vbmapp: "VB-MAPP",
  pdf: "PDF",
  p2p: "peer-to-peer",
  bcba: "BCBA",
  rbt: "RBT",
  id: "ID",
  ids: "IDs",
};

const fixWords = (s: string) =>
  s
    .split(" ")
    .filter(Boolean)
    .map((w) => WORDS[w.toLowerCase()] ?? w)
    .join(" ");

const sentence = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "payor_rule:verify" → "Payor rule: verify"; "ai:call" → "AI call"; "read:findMany" → "Record read (findMany)". */
export function actionLabel(action: string): string {
  if (ACTIONS[action]) return ACTIONS[action];
  const [head = "", ...rest] = action.split(":");
  const tail = rest.join(":");
  if (head === "read" || head === "write") return `Record ${head}${tail ? ` (${tail})` : ""}`;
  const h = sentence(fixWords(head.replace(/_/g, " ")));
  return tail ? `${h}: ${fixWords(tail.replace(/_/g, " "))}` : h;
}

const RECORDS: Record<string, string> = {
  ClientPayor: "Client insurance",
  MilestoneScore: "VB-MAPP milestone score",
  Org: "Practice",
  Route: "Page",
  Endpoint: "API endpoint",
  PlanSectionRevision: "Plan section revision",
};

/** "PlanSection" → "Plan section"; "BenefitsCheck" → "Benefits check"; "VbmappImport" → "VB-MAPP import". */
export function recordLabel(entityType: string): string {
  if (RECORDS[entityType]) return RECORDS[entityType];
  const words = entityType
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase();
  return sentence(fixWords(words));
}

/** The details column: the full metadata, and a one-line preview of it. */
export function auditDetails(
  meta: unknown,
  previewLength = 160,
): { full: string; preview: string; long: boolean } {
  const oneLine = JSON.stringify(meta ?? {});
  const long = oneLine.length > previewLength;
  return {
    full: JSON.stringify(meta ?? {}, null, 2),
    preview: long ? `${oneLine.slice(0, previewLength)}…` : oneLine,
    long,
  };
}
