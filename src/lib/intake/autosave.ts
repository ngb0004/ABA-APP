/**
 * Intake draft autosave: answers are saved about a second after typing stops, one save at a time,
 * so typed answers are never lost (a Submit that fails its checks keeps them too).
 *
 * A save carries only what this page changed since the answers it last knew the server held (the
 * answers it opened with, then each save that worked): a changed field carries its answer, a cleared
 * one is sent as `null` so the server removes it (a stale "yes" must not keep raising a safety
 * flag). A field this page did not change is never sent, so answers saved meanwhile from another tab
 * or device are not erased by a stale page. Fields the form does not show (restricted ones for a
 * role that cannot see them) are never sent either.
 *
 * Pure logic: the network call and timers are injected, so it runs (and is tested) without a browser.
 */

export type IntakePayload = Record<string, unknown>;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The shown fields whose answer differs from `base` (what the server is known to hold), with `null`
 * for one cleared. Without a base: every shown field.
 */
export function intakePayload(
  fieldIds: string[],
  answers: Record<string, unknown>,
  base?: Record<string, unknown>,
): IntakePayload {
  return Object.fromEntries(
    fieldIds.filter((id) => !base || !same(answers[id], base[id])).map((id) => [id, answers[id] ?? null]),
  );
}

/** What the server holds once a save of `payload` worked: the base with the payload applied. */
export function applySaved(base: Record<string, unknown>, payload: IntakePayload): Record<string, unknown> {
  const out = { ...base };
  for (const [k, v] of Object.entries(payload)) {
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

export type IntakeSaveOutcome = { ok: true; issues: string[] } | { ok: false; error: string };

export type IntakeAutosaveState = {
  saving: boolean;
  /** Something typed is not yet saved (waiting, in flight, or its save failed). */
  dirty: boolean;
  /** Why the last save failed (null when it worked). */
  error: string | null;
  /** Answers the server could not keep yet (half-finished), as plain sentences. */
  issues: string[];
  /** At least one save worked since the page opened. */
  saved: boolean;
};

type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void };

export const INTAKE_AUTOSAVE_DELAY_MS = 1000;

export class IntakeAutosave {
  private latest: IntakePayload | null = null;
  private timer: unknown = null;
  private inFlight: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private state: IntakeAutosaveState = { saving: false, dirty: false, error: null, issues: [], saved: false };

  constructor(
    private opts: {
      save: (payload: IntakePayload, keepalive: boolean) => Promise<IntakeSaveOutcome>;
      timers?: Timers;
      delayMs?: number;
    },
  ) {}

  private get timers(): Timers {
    return (
      this.opts.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as never) }
    );
  }

  getState = () => this.state;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private update(p: Partial<IntakeAutosaveState>) {
    this.state = { ...this.state, ...p };
    for (const fn of this.listeners) fn();
  }

  /** The form changed: save it after a pause in typing. */
  change(payload: IntakePayload) {
    this.latest = payload;
    this.update({ dirty: true });
    if (this.timer !== null) this.timers.clear(this.timer);
    this.timer = this.timers.set(() => {
      this.timer = null;
      void this.flush();
    }, this.opts.delayMs ?? INTAKE_AUTOSAVE_DELAY_MS);
  }

  /** Save now (and wait for any save in flight). True when everything typed is saved. */
  async flush(): Promise<boolean> {
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    while (this.inFlight) await this.inFlight;
    if (!this.latest) return !this.state.dirty;
    const payload = this.latest;
    this.latest = null;
    this.update({ saving: true });
    let ok = false;
    this.inFlight = (async () => {
      let out: IntakeSaveOutcome;
      try {
        out = await this.opts.save(payload, false);
      } catch {
        out = { ok: false, error: "Could not reach the server" };
      }
      ok = out.ok;
      if (out.ok)
        this.update({
          saving: false,
          dirty: this.latest !== null || out.issues.length > 0,
          error: null,
          issues: out.issues,
          saved: true,
        });
      else {
        // Keep the failed answers to send again with the next change or flush.
        if (!this.latest) this.latest = payload;
        this.update({ saving: false, dirty: true, error: out.error });
      }
    })();
    await this.inFlight;
    this.inFlight = null;
    return ok && !this.state.dirty;
  }

  /** The page is being left: send anything unsaved at once, in a request that outlives the page. */
  leave() {
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    if (!this.latest) return;
    const payload = this.latest;
    this.latest = null;
    void this.opts.save(payload, true).catch(() => undefined);
  }

  /** Unsaved answers, for the "leave this page?" warning. */
  hasUnsaved() {
    return this.state.dirty || this.latest !== null;
  }
}
