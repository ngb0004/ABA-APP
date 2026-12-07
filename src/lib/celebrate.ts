/**
 * Celebrations: a short, warm note when someone finishes a piece of their own work (approves a
 * section, confirms imported scores, approves the last goal, exports a packet). Pure and
 * client-safe: the picker decides the words; src/components/celebrate.tsx shows them.
 *
 * The voice is warm and professional, for clinicians: no childish or sarcastic lines, and no
 * clinical claims about the client or the plan's quality.
 */

/** A user with no stored choice sees celebrations: the preference is opt-out. */
export const CELEBRATIONS_DEFAULT = true;

/** Whether to show celebrations for a stored preference (missing means the default). */
export function celebrationsEnabled(stored: boolean | null | undefined): boolean {
  return stored ?? CELEBRATIONS_DEFAULT;
}

/** Rotated after each section approval that is not a milestone. */
export const SECTION_MESSAGES = [
  "Nice work — section approved!",
  "One more down. You're making great progress.",
  "That's a strong section. Keep it going!",
  "Approved. Steady progress, well done.",
  "Great job. This plan is coming together.",
  "Another section done. Nicely handled.",
  "Well done! That one is locked in.",
  "Good momentum. On to the next one.",
  "Section approved. Thanks for the careful review.",
  "Look at that progress!",
  "Solid work. Keep the momentum going.",
  "Done and approved. Nice!",
  "You're on a roll.",
  "That's one more off your list.",
  "Careful review pays off. Approved!",
  "Excellent. Another piece of the plan is ready.",
  "Nicely done. The finish line is getting closer.",
  "Great progress. Take a breath, then keep going.",
  "Approved! Your review keeps this plan moving.",
  "Way to go. One step closer to submission.",
] as const;

export const FIRST_SECTION_MESSAGE = "First section approved. Great start!";
export const HALFWAY_MESSAGE = "Halfway there! Keep up the great work.";
export const LAST_SECTION_MESSAGE =
  "Every section is approved! The plan is ready for the pre-submission audit.";
export const ASSESSMENT_MESSAGE = "Scores confirmed and saved. Nice work!";
export const ALL_GOALS_MESSAGE = "Every goal is approved. Great work!";
export const EXPORT_MESSAGE = "Packet exported. Great work seeing this one through!";

export type CelebrationEvent =
  | { kind: "section"; done: number; total: number; planId: string }
  | { kind: "assessment" }
  | { kind: "goals"; done: number; total: number }
  | { kind: "export" };

export type Milestone = "first" | "halfway" | "last";

export type Celebration = {
  message: string;
  /** e.g. "13 of 23 sections approved". */
  progress: string | null;
  milestone: Milestone | null;
  /** A bigger (still short) burst, for finishing everything. */
  big: boolean;
  /** Where to go next, for the last section. */
  link: { href: string; label: string } | null;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The milestone this approval reached, if any (last beats first beats halfway). */
export function sectionMilestone(done: number, total: number): Milestone | null {
  if (total <= 0 || done <= 0) return null;
  if (done >= total) return "last";
  if (done === 1) return "first";
  // The approval that crossed the half: before it, under half were done; now at least half are.
  if (done * 2 >= total && (done - 1) * 2 < total) return "halfway";
  return null;
}

/**
 * Picks a rotating message from the list, never the one shown just before (`previous`).
 * `random` returns a number in [0, 1), like Math.random.
 */
export function pickRotating(previous: string | null, random: () => number = Math.random): string {
  const pool = SECTION_MESSAGES.filter((m) => m !== previous);
  const i = Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)));
  return pool[i];
}

/** The words for a completion. `previous` is the last message shown, so it is not repeated. */
export function pickCelebration(
  e: CelebrationEvent,
  previous: string | null = null,
  random: () => number = Math.random,
): Celebration {
  switch (e.kind) {
    case "section": {
      const total = Math.max(0, e.total);
      const done = Math.min(Math.max(0, e.done), total);
      const progress =
        total > 0 ? `${done} of ${total} ${plural(total, "section", "sections")} approved` : null;
      const milestone = sectionMilestone(done, total);
      if (milestone === "last")
        return {
          message: LAST_SECTION_MESSAGE,
          progress,
          milestone,
          big: true,
          link: { href: `/plans/${e.planId}/packet`, label: "Go to the packet and audit" },
        };
      const message =
        milestone === "first"
          ? FIRST_SECTION_MESSAGE
          : milestone === "halfway"
            ? HALFWAY_MESSAGE
            : pickRotating(previous, random);
      return { message, progress, milestone, big: false, link: null };
    }
    case "goals":
      return {
        message: ALL_GOALS_MESSAGE,
        progress: `${e.done} of ${e.total} ${plural(e.total, "goal", "goals")} approved`,
        milestone: "last",
        big: true,
        link: null,
      };
    case "assessment":
      return { message: ASSESSMENT_MESSAGE, progress: null, milestone: null, big: false, link: null };
    case "export":
      return { message: EXPORT_MESSAGE, progress: null, milestone: null, big: false, link: null };
  }
}
