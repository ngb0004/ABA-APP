/**
 * Turns a written caption into the words the narrator speaks. Captions keep the written form; only
 * the voice uses this. Each entry was checked against the phonemes the narrator (Kokoro, espeak
 * American English) produces: letters that are spelled out get spaces, a lone "A" is written "eh"
 * (a bare "A" is read as the article "uh"), and plurals take "'s" so the last letter stays a letter.
 */

/** Whole-word replacements (case-sensitive). Longer forms first where one contains another. */
const WORDS: [string, string][] = [
  ["BCaBAs", "B C eh B A's"],
  ["BCaBA", "B C eh B A"],
  ["BCBAs", "B C B A's"],
  ["BCBA", "B C B A"],
  ["RBTs", "R B T's"],
  ["RBT", "R B T"],
  ["VB-MAPP", "V B MAPP"],
  ["ABLLS-R", "Ables R"],
  ["AFLS", "eh F L S"],
  ["HIPAA", "Hippa"],
  ["TOTP", "authenticator"],
  ["CPT", "C P T"],
  ["PDFs", "P D F's"],
  ["PDF", "P D F"],
  ["ZIP", "zip"],
  ["IEP", "I E P"],
  ["IFSP", "I F S P"],
  ["IDs", "I D's"],
  ["ID", "I D"],
  ["OK", "okay"],
  ["Testchild", "Test child"],
  ["reauths", "re-auths"],
  ["reauth", "re-auth"],
  ["Reauth", "Re-auth"],
];

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

function spokenDate(y: string, m: string, d: string): string | null {
  const month = MONTHS[Number(m) - 1];
  const day = Number(d);
  if (!month || day < 1 || day > 31) return null;
  return `${month} ${day}, ${y}`;
}

/** The spoken form of a caption (see the file comment). */
export function speechText(written: string): string {
  let s = written.replace(/\s+/g, " ").trim();
  // Placeholders like {{goal.6.baseline_pct}} are read as "a placeholder"; give the caption a
  // `say` text when the wording around one needs more care.
  s = s.replace(/\{\{[^}]*\}\}/g, "a placeholder");
  s = s.replace(/\be\.g\.,?/gi, "for example").replace(/\bi\.e\.,?/gi, "that is");
  s = s.replace(/\s*&\s*/g, " and ");
  // Dates: 2026-12-07 and 12/07/2026 read as "December 7, 2026".
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m, y, mo, d) => spokenDate(y, mo, d) ?? m);
  s = s.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (m, mo, d, y) => spokenDate(y, mo, d) ?? m);
  // Times: 9:00 AM -> "9 AM", 9:05 -> "9 oh 5", 9:30 -> "9 30".
  s = s.replace(/\b(\d{1,2}):00\b/g, "$1");
  s = s.replace(/\b(\d{1,2}):0(\d)\b/g, "$1 oh $2");
  s = s.replace(/\b(\d{1,2}):(\d{2})\b/g, "$1 $2");
  // Codes of exactly five digits (CPT codes, ZIP codes) are read digit by digit: "9 7 1 5 3".
  s = s.replace(/(?<![\d.,])\d{5}(?![\d.,]?\d)/g, (m) => m.split("").join(" "));
  // Units after a number.
  s = s.replace(/\b(\d+) ?h\/(week|wk)\b/g, "$1 hours a week");
  s = s.replace(/\b(\d+) ?min\b/g, "$1 minutes");
  s = s.replace(/\b(\d+) ?hrs?\b/g, "$1 hours");
  for (const [w, say] of WORDS) s = s.replace(new RegExp(`(?<![\\w-])${escape(w)}(?![\\w-])`, "g"), say);
  // A slash between words reads as "or" ("None / not applicable").
  s = s.replace(/([A-Za-z0-9'])\s*\/\s*(?=[A-Za-z0-9])/g, "$1 or ");
  // Square brackets are not spoken: "[Client]" is read as "Client".
  s = s.replace(/[[\]]/g, "");
  return s.replace(/\s+/g, " ").trim();
}
