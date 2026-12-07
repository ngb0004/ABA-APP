/**
 * Header profiles for session exports from practice-management and data-collection systems.
 *
 * These are data, not code paths, and they are best guesses: each system lets a practice choose
 * report columns, and vendors rename them. A profile only suggests which column holds which field;
 * the person always confirms or changes the mapping before anything is read, and the confirmed
 * mapping is saved for the practice and offered next time (session_import_mapping). Real column
 * names should be checked against a de-identified sample export (docs/SESSION_IMPORT.md).
 *
 * Notes columns are never imported, and neither are columns that only hold identity or insurance
 * details (birth dates, member IDs, diagnoses, addresses).
 */

export const IMPORT_FIELDS = [
  "clientName",
  "clientFirstName",
  "clientLastName",
  "clientId",
  "date",
  "start",
  "end",
  "minutes",
  "hours",
  "duration",
  "units",
  "serviceCode",
  "modifiers",
  "provider",
  "credential",
  "location",
  "status",
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export type ColumnMapping = Partial<Record<ImportField, string>>;

export const FIELD_LABELS: Record<ImportField, string> = {
  clientName: "Client name",
  clientFirstName: "Client first name",
  clientLastName: "Client last name",
  clientId: "Client ID or MRN (the practice's own)",
  date: "Date of service",
  start: "Start time",
  end: "End time",
  minutes: "Duration in minutes",
  hours: "Duration in hours",
  duration: "Duration (hours:minutes or with a unit)",
  units: "Billed units",
  serviceCode: "Service code (CPT, with or without modifiers)",
  modifiers: "Modifiers",
  provider: "Staff / rendering provider",
  credential: "Staff credential",
  location: "Place of service",
  status: "Appointment status",
};

/** Lower case, letters and digits only, single spaces: "Duration (min)" → "duration min". */
export const normalizeHeader = (h: string) =>
  h
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Synonyms every profile understands (normalized). Order matters: the first match wins. */
const COMMON: Record<ImportField, string[]> = {
  clientName: [
    "client",
    "client name",
    "learner",
    "learner name",
    "patient",
    "patient name",
    "consumer",
    "individual",
    "child",
    "student",
    "client full name",
  ],
  clientFirstName: ["client first name", "first name", "patient first name", "learner first name"],
  clientLastName: ["client last name", "last name", "patient last name", "learner last name"],
  clientId: [
    "client id",
    "client number",
    "client code",
    "mrn",
    "medical record number",
    "patient id",
    "learner id",
    "chart number",
    "account number",
    "external id",
  ],
  date: ["date of service", "service date", "dos", "session date", "appointment date", "visit date", "date"],
  start: [
    "start time",
    "start",
    "time in",
    "time from",
    "from",
    "session start",
    "appointment start",
    "begin time",
  ],
  end: ["end time", "end", "time out", "time to", "to", "session end", "appointment end", "stop time"],
  minutes: ["minutes", "duration min", "duration minutes", "total minutes", "session minutes", "mins"],
  hours: ["hours", "duration hours", "duration hrs", "total hours", "hours worked"],
  duration: ["duration", "session duration", "length", "time worked"],
  units: ["units", "billed units", "billable units", "units billed", "unit count", "quantity", "qty"],
  serviceCode: [
    "service code",
    "cpt",
    "cpt code",
    "procedure code",
    "billing code",
    "procedure",
    "hcpcs",
    "service",
    "code",
  ],
  modifiers: ["modifiers", "modifier", "modifier 1", "mod"],
  provider: [
    "provider",
    "rendering provider",
    "staff",
    "staff name",
    "staff member",
    "technician",
    "therapist",
    "clinician",
    "employee",
    "provider name",
  ],
  credential: [
    "credential",
    "provider credential",
    "staff credential",
    "staff title",
    "provider type",
    "title",
  ],
  location: ["place of service", "pos", "location", "service location", "setting"],
  status: ["status", "appointment status", "session status", "visit status"],
};

export type SessionProfile = {
  key: string;
  name: string;
  /** Headers (normalized) whose presence suggests this system's export. */
  signature: string[];
  /** Synonyms tried before the common ones. */
  synonyms: Partial<Record<ImportField, string[]>>;
};

/**
 * Best-guess layouts. None is verified against a vendor's documentation; they are starting points
 * for the mapping step, which the person always confirms.
 */
export const SESSION_PROFILES: SessionProfile[] = [
  {
    key: "centralreach",
    name: "CentralReach",
    signature: ["date of service", "time worked from", "time worked to", "procedure code", "client id"],
    synonyms: {
      start: ["time worked from"],
      end: ["time worked to"],
      clientName: ["client"],
      provider: ["provider"],
      credential: ["provider credential"],
      status: ["appointment status"],
    },
  },
  {
    key: "catalyst",
    name: "Catalyst",
    signature: ["learner", "session date", "session status", "duration min", "service"],
    synonyms: {
      clientName: ["learner"],
      date: ["session date"],
      minutes: ["duration min"],
      serviceCode: ["service"],
      status: ["session status"],
    },
  },
  {
    key: "rethink",
    name: "Rethink",
    signature: ["patient", "appointment date", "appointment status", "rendering provider", "billing code"],
    synonyms: {
      clientName: ["patient"],
      date: ["appointment date"],
      provider: ["rendering provider"],
      serviceCode: ["billing code"],
      status: ["appointment status"],
    },
  },
  {
    key: "motivity",
    name: "Motivity",
    signature: ["learner", "therapist", "session duration", "session start", "session end"],
    synonyms: {
      clientName: ["learner"],
      provider: ["therapist"],
      start: ["session start"],
      end: ["session end"],
      duration: ["session duration"],
    },
  },
  {
    key: "theralytics",
    name: "Theralytics",
    signature: ["time in", "time out", "staff member", "dos", "cpt"],
    synonyms: { start: ["time in"], end: ["time out"], provider: ["staff member"], date: ["dos"] },
  },
  { key: "generic", name: "Other system (generic)", signature: [], synonyms: {} },
];

export const PROFILE_KEYS = SESSION_PROFILES.map((p) => p.key);
export const profileByKey = (key: string) => SESSION_PROFILES.find((p) => p.key === key) ?? null;

/** Headers that are never imported, whatever the mapping says (normalized; also matched as a prefix). */
const NEVER = [
  ["note", "notes are never imported"],
  ["notes", "notes are never imported"],
  ["session note", "notes are never imported"],
  ["session notes", "notes are never imported"],
  ["comment", "notes are never imported"],
  ["comments", "notes are never imported"],
  ["narrative", "notes are never imported"],
  ["soap", "notes are never imported"],
  ["summary", "notes are never imported"],
  ["dob", "birth dates are not needed"],
  ["date of birth", "birth dates are not needed"],
  ["birth date", "birth dates are not needed"],
  ["birthdate", "birth dates are not needed"],
  ["member id", "insurance IDs are not needed"],
  ["subscriber id", "insurance IDs are not needed"],
  ["insurance id", "insurance IDs are not needed"],
  ["policy number", "insurance IDs are not needed"],
  ["ssn", "not needed"],
  ["social security", "not needed"],
  ["diagnosis", "diagnoses are not needed"],
  ["address", "addresses are not needed"],
  ["phone", "not needed"],
  ["email", "not needed"],
  ["guardian", "not needed"],
  ["signature", "not needed"],
] as const;

/** Why a column is never imported, or null. */
export function neverImported(header: string): string | null {
  const h = normalizeHeader(header);
  for (const [n, why] of NEVER) if (h === n || h.startsWith(`${n} `) || h.endsWith(` ${n}`)) return why;
  return null;
}

/** The profile whose signature the headers match best (at least two of its headers), else generic. */
export function detectProfile(headers: string[]): { profile: SessionProfile; matched: number } {
  const have = new Set(headers.map(normalizeHeader));
  let best: { profile: SessionProfile; matched: number } | null = null;
  for (const p of SESSION_PROFILES) {
    if (!p.signature.length) continue;
    const matched = p.signature.filter((s) => have.has(s)).length;
    if (matched >= 2 && (!best || matched > best.matched)) best = { profile: p, matched };
  }
  return best ?? { profile: profileByKey("generic")!, matched: 0 };
}

/**
 * The suggested mapping: a saved mapping's columns where the file has them, then the profile's own
 * synonyms, then the common ones. A column is used for one field only; never-imported columns never.
 */
export function suggestMapping(
  profile: SessionProfile,
  headers: string[],
  saved?: ColumnMapping | null,
): ColumnMapping {
  const byNorm = new Map<string, string>();
  for (const h of headers)
    if (!neverImported(h) && !byNorm.has(normalizeHeader(h))) byNorm.set(normalizeHeader(h), h);
  const used = new Set<string>();
  const out: ColumnMapping = {};
  if (saved)
    for (const f of IMPORT_FIELDS) {
      const h = saved[f];
      if (h && headers.includes(h) && !neverImported(h) && !used.has(h)) {
        out[f] = h;
        used.add(h);
      }
    }
  for (const f of IMPORT_FIELDS) {
    if (out[f]) continue;
    for (const syn of [...(profile.synonyms[f] ?? []), ...COMMON[f]]) {
      const h = byNorm.get(syn);
      if (h && !used.has(h)) {
        out[f] = h;
        used.add(h);
        break;
      }
    }
  }
  // A full name column makes separate first/last columns unnecessary, and the reverse.
  if (out.clientFirstName && out.clientLastName && out.clientName && !saved?.clientName)
    delete out.clientName;
  return out;
}

export type MappingProblem = string;

/** What a mapping still needs before rows can be read (plain sentences). */
export function mappingProblems(
  mapping: ColumnMapping,
  headers: string[],
  scopedToClient: boolean,
): MappingProblem[] {
  const problems: string[] = [];
  const seen = new Map<string, ImportField>();
  for (const f of IMPORT_FIELDS) {
    const h = mapping[f];
    if (!h) continue;
    if (!headers.includes(h)) problems.push(`The file has no column "${h}" (${FIELD_LABELS[f]})`);
    const why = neverImported(h);
    if (why) problems.push(`The column "${h}" is never imported (${why})`);
    const other = seen.get(h);
    if (other) problems.push(`"${h}" is chosen for both ${FIELD_LABELS[other]} and ${FIELD_LABELS[f]}`);
    seen.set(h, f);
  }
  if (!mapping.date) problems.push("Choose the column with the date of service");
  if (!mapping.serviceCode) problems.push("Choose the column with the service code (CPT)");
  if (!mapping.start) problems.push("Choose the column with the start time");
  if (!mapping.units && !mapping.end && !mapping.minutes && !mapping.hours && !mapping.duration)
    problems.push("Choose a column with the units, the end time, or the duration");
  const hasClient =
    !!mapping.clientName || !!mapping.clientId || (!!mapping.clientFirstName && !!mapping.clientLastName);
  if (!hasClient && !scopedToClient)
    problems.push("Choose the column that says which client each session is for (name or client ID)");
  if (!!mapping.clientFirstName !== !!mapping.clientLastName)
    problems.push("Choose both the first-name and last-name columns, or neither");
  return problems;
}
