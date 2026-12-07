/**
 * The how-to video sections, shared by the recorder (tutorials/record.ts) and the in-app Help page.
 * Plain data only: the app imports this module (client components included), so no Node imports.
 *
 * `routes` are app paths in Next.js form ("/clients/[id]/intake"). A page whose path matches one of
 * them shows a small "Watch how" link to /help#<key>.
 */
export type TutorialSection = {
  key: string;
  title: string;
  /** One line, plain words: what this video teaches. */
  summary: string;
  /** Help page grouping. */
  group: "Start here" | "Clients and clinical work" | "Plans and reauthorization" | "Practice admin";
  routes: string[];
};

export const TUTORIALS: readonly TutorialSection[] = [
  {
    key: "getting-started",
    title: "Signing in and finding your way around",
    summary:
      "Sign in with your password and authenticator code, read the caseload, and find each part of the app.",
    group: "Start here",
    routes: ["/"],
  },
  {
    key: "clients",
    title: "Adding and managing clients",
    summary: "Add a client, find them in your list, and use the client page as the home for their records.",
    group: "Clients and clinical work",
    routes: ["/clients", "/clients/new", "/clients/[id]"],
  },
  {
    key: "intake",
    title: "Parent intake",
    summary: "Record what the family tells you at intake, and see which answers never go to the AI.",
    group: "Clients and clinical work",
    routes: ["/clients/[id]/intake"],
  },
  {
    key: "assessments",
    title: "Assessments (VB-MAPP and others)",
    summary: "Import or enter assessment scores, check them, and confirm them so plans can use them.",
    group: "Clients and clinical work",
    routes: [
      "/clients/[id]/assessments",
      "/clients/[id]/vbmapp",
      "/vbmapp/imports/[id]",
      "/assessments/imports/[id]",
    ],
  },
  {
    key: "goals",
    title: "Writing and managing goals",
    summary: "Write goals from the goal bank, track their data, and keep baselines and mastery dates right.",
    group: "Clients and clinical work",
    routes: ["/clients/[id]/goals"],
  },
  {
    key: "treatment-plan",
    title: "Building the treatment plan",
    summary:
      "Start a plan, let the AI draft each section, then review, edit and approve every section yourself.",
    group: "Plans and reauthorization",
    routes: ["/plans/[id]"],
  },
  {
    key: "reauth-packet",
    title: "Reauthorization packet and export",
    summary: "Run the pre-submission check, fix what it finds, and export the packet for the payor.",
    group: "Plans and reauthorization",
    routes: ["/plans/[id]/packet"],
  },
  {
    key: "records",
    title: "Session records and right-of-access export",
    summary: "See delivered sessions and units, and give a family a copy of their child's record when asked.",
    group: "Clients and clinical work",
    routes: ["/clients/[id]/records"],
  },
  {
    key: "payors",
    title: "Payor rules and client requirements",
    summary:
      "See what each insurance plan asks for, where each rule comes from, and what a client still needs.",
    group: "Plans and reauthorization",
    routes: ["/payors", "/clients/[id]/requirements"],
  },
  {
    key: "team",
    title: "Team, roles and care teams (Settings)",
    summary: "Invite your team, give each person the right role, and choose which clients each person sees.",
    group: "Practice admin",
    routes: ["/settings"],
  },
  {
    key: "audit",
    title: "The audit log",
    summary: "See who did what, to which record, and when, including every AI draft.",
    group: "Practice admin",
    routes: ["/audit"],
  },
];

export const TUTORIAL_GROUPS = [
  "Start here",
  "Clients and clinical work",
  "Plans and reauthorization",
  "Practice admin",
] as const satisfies readonly TutorialSection["group"][];

export function tutorialByKey(key: string): TutorialSection | undefined {
  return TUTORIALS.find((t) => t.key === key);
}

const routeRegex = (route: string) =>
  new RegExp(`^${route.replace(/\[[^\]/]+\]/g, "[^/]+").replace(/\/$/, "")}/?$`);

/** The section whose routes match this path exactly ("/clients/abc/intake" -> intake), if any. */
export function tutorialForPath(path: string): TutorialSection | undefined {
  const clean = path.split(/[?#]/)[0] || "/";
  // Literal routes win over [id] ones ("/clients/new" is literal; "/clients/[id]" would also match).
  const all = TUTORIALS.flatMap((t) => t.routes.map((r) => ({ t, r })));
  const literal = all.find(({ r }) => !r.includes("[") && routeRegex(r).test(clean));
  return (literal ?? all.find(({ r }) => routeRegex(r).test(clean)))?.t;
}
