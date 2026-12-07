/**
 * Hosted demo mode (DEMO_MODE=true). The demo runs on ordinary hosting without
 * HIPAA safeguards, so it must never receive real documents: uploads are limited
 * to the bundled synthetic sample files, matched by content hash.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "./audit";
import { sampleFilesAllowed } from "./env";
import { HttpError } from "./log";

export const isDemo = () => process.env.DEMO_MODE === "true";

export const DEMO_SAMPLES = {
  vbmapp: [
    "sample_B_level1.xlsm",
    "sample_A_level2.xlsm",
    "sample_G_level1.xlsm",
    "sample_G_two_admins.xlsm",
    "blank_template.xlsm",
  ],
  letters: [
    "client2_cigna_approval.txt",
    "client2_cigna_approval.pdf",
    "client3_tricare_rfi.txt",
    "denial.txt",
    "reduction.txt",
    "p2p_offer.txt",
  ],
  /**
   * Score files for assessments other than VB-MAPP (scripts/build-assessment-fixtures.ts; the
   * ABLLS-R skills grids from scripts/build-ablls-fixtures.ts).
   */
  assessments: [
    "vineland3_scores.pdf",
    "srs2_scores.png",
    "ablls_r_areas.xlsx",
    "afls_basic_living.csv",
    "pddbi_parent.txt",
    "psi4_scores.docx",
    "ablls_r_grid.xlsx",
    "ablls_r_grid.csv",
    "ablls_r_grid.pdf",
    "ablls_r_grid.png",
  ],
  /**
   * Session exports in the layouts of other systems (scripts/build-session-import-fixtures.ts), for
   * the fictional clients of the sample practice. Their dates are written for SESSION_SAMPLE_AS_OF.
   */
  sessions: ["centralreach_sessions.csv", "catalyst_sessions.csv", "generic_sessions.xlsx"],
} as const;

/**
 * The dataset date the session sample files are written for. On import, a sample's dates move by the
 * days between this and the app's "today", so they fall inside the seeded authorizations wherever the
 * synthetic practice was seeded (src/lib/services/session-imports.ts). Real files are never moved.
 */
export const SESSION_SAMPLE_AS_OF = "2026-10-29";

let sessionSampleHashes: Set<string> | null = null;
/** Is this file one of the bundled session sample files (by content hash)? */
export function isSessionSample(data: Buffer): boolean {
  if (!sampleFilesAllowed()) return false;
  sessionSampleHashes ??= new Set(DEMO_SAMPLES.sessions.map((n) => sha256(sampleFile("sessions", n))));
  return sessionSampleHashes.has(sha256(data));
}

/** The assessment type (and module) each sample file holds, so the picker can offer the right ones. */
export const ASSESSMENT_SAMPLE_TYPES: Record<(typeof DEMO_SAMPLES.assessments)[number], string> = {
  "vineland3_scores.pdf": "vineland_3",
  "srs2_scores.png": "srs_2",
  "ablls_r_areas.xlsx": "ablls_r",
  "afls_basic_living.csv": "afls:basic_living",
  "pddbi_parent.txt": "pddbi",
  "psi4_scores.docx": "psi_4",
  "ablls_r_grid.xlsx": "ablls_r",
  "ablls_r_grid.csv": "ablls_r",
  "ablls_r_grid.pdf": "ablls_r",
  "ablls_r_grid.png": "ablls_r",
};
export type SampleKind = keyof typeof DEMO_SAMPLES;

/** A bundled synthetic sample. Refused (404) on a production deployment, where only real uploads belong. */
export function sampleFile(kind: SampleKind, name: string): Buffer {
  if (!sampleFilesAllowed()) throw new HttpError(404, "Not found");
  if (!(DEMO_SAMPLES[kind] as readonly string[]).includes(name))
    throw new HttpError(404, "Unknown sample file");
  return readFileSync(path.join(process.cwd(), "fixtures", kind, name));
}

let hashes: Set<string> | null = null;
function sampleHashes() {
  hashes ??= new Set(
    (Object.keys(DEMO_SAMPLES) as SampleKind[]).flatMap((k) =>
      DEMO_SAMPLES[k].map((n) => sha256(sampleFile(k, n))),
    ),
  );
  return hashes;
}

/** In demo mode, reject anything that is not one of the bundled synthetic samples. */
export function assertDemoUploadAllowed(data: Buffer) {
  if (isDemo() && !sampleHashes().has(sha256(data)))
    throw new HttpError(
      403,
      "This is the demo site: only the bundled sample files can be uploaded. Never upload real client documents here.",
    );
}
