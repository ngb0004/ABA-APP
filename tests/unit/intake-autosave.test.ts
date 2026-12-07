import { describe, expect, it } from "vitest";
import { applySaved, IntakeAutosave, intakePayload, type IntakeSaveOutcome } from "@/lib/intake/autosave";

function fakeTimers() {
  const pending: { fn: () => void; ms: number }[] = [];
  return {
    timers: {
      set: (fn: () => void, ms: number) => {
        const h = { fn, ms };
        pending.push(h);
        return h;
      },
      clear: (h: unknown) => {
        const i = pending.indexOf(h as never);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    pending,
    fire: () => pending.splice(0).forEach((h) => h.fn()),
  };
}

describe("intake payload", () => {
  it("names every shown field, with null for a cleared one", () => {
    expect(intakePayload(["inhaler", "seizures"], { seizures: { value: true } })).toEqual({
      inhaler: null,
      seizures: { value: true },
    });
  });
});

describe("intake payload from a page that may be stale", () => {
  const ids = ["inhaler", "seizures", "diet"];
  it("sends only what this page changed since the answers it knows the server holds", () => {
    // Opened with nothing answered; another tab then saved seizures and diet (this page never saw it).
    const base = {};
    // Typing one answer here must not send the other two as cleared.
    expect(intakePayload(ids, { inhaler: { value: true } }, base)).toEqual({ inhaler: { value: true } });
  });

  it("still sends a field this page cleared, as null, and nothing once saved", () => {
    let base: Record<string, unknown> = { inhaler: { value: true }, diet: { value: "none" } };
    const now = { diet: { value: "none" } };
    const p = intakePayload(ids, now, base);
    expect(p).toEqual({ inhaler: null });
    base = applySaved(base, p);
    expect(base).toEqual({ diet: { value: "none" } });
    expect(intakePayload(ids, now, base)).toEqual({});
  });
});

describe("intake autosave", () => {
  it("saves once after typing pauses, with the latest answers", async () => {
    const sent: unknown[] = [];
    const t = fakeTimers();
    const q = new IntakeAutosave({
      save: async (p) => {
        sent.push(p);
        return { ok: true, issues: [] };
      },
      timers: t.timers,
    });
    q.change({ inhaler: { value: true } });
    q.change({ inhaler: null });
    expect(t.pending).toHaveLength(1);
    expect(q.hasUnsaved()).toBe(true);
    t.fire();
    await q.flush();
    expect(sent).toEqual([{ inhaler: null }]);
    expect(q.getState()).toMatchObject({ dirty: false, saved: true, error: null });
    expect(q.hasUnsaved()).toBe(false);
  });

  it("keeps a failed save to send again, and says why", async () => {
    let fail = true;
    const sent: unknown[] = [];
    const q = new IntakeAutosave({
      save: async (p): Promise<IntakeSaveOutcome> => {
        sent.push(p);
        return fail ? { ok: false, error: "Server unavailable" } : { ok: true, issues: [] };
      },
      timers: fakeTimers().timers,
    });
    q.change({ inhaler: { value: true } });
    expect(await q.flush()).toBe(false);
    expect(q.getState().error).toBe("Server unavailable");
    expect(q.hasUnsaved()).toBe(true);
    fail = false;
    expect(await q.flush()).toBe(true);
    expect(sent).toEqual([{ inhaler: { value: true } }, { inhaler: { value: true } }]);
  });

  it("half-finished answers the server could not keep count as unsaved", async () => {
    const q = new IntakeAutosave({
      save: async () => ({ ok: true, issues: ["Current medications: Too small"] }),
      timers: fakeTimers().timers,
    });
    q.change({ medications: { value: [{}] } });
    expect(await q.flush()).toBe(false);
    expect(q.getState().issues).toEqual(["Current medications: Too small"]);
    expect(q.hasUnsaved()).toBe(true);
  });

  it("leaving the page sends what is unsaved in a request that outlives it", () => {
    const calls: boolean[] = [];
    const q = new IntakeAutosave({
      save: async (_p, keepalive) => {
        calls.push(keepalive);
        return { ok: true, issues: [] };
      },
      timers: fakeTimers().timers,
    });
    q.leave();
    expect(calls).toEqual([]);
    q.change({ inhaler: null });
    q.leave();
    expect(calls).toEqual([true]);
  });
});
