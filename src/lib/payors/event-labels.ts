/**
 * Human labels for the payor events a client record can hold ("bcba_transfer" → "BCBA transfer"),
 * taken from the payor rule data: each word keeps the spelling the rules and payor names use
 * ("UMR", "Aetna Better Health", "Medicaid"), and the label says which payor asks for what when the
 * event happens. Nothing here is a requirement; the rules stay data (seed/payors.yaml).
 */

export type EventRule = { payorName: string; params: unknown };

/** Credentials and terms written in capitals wherever they appear. */
const ACRONYMS: Record<string, string> = { bcba: "BCBA", rbt: "RBT", bcaba: "BCaBA", qhp: "QHP", pa: "PA" };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An event id in words, spelled as the given texts spell each word. */
export function eventWords(event: string, corpus: string[] = []): string {
  const text = corpus.join(" \n ");
  const words = event.split("_").filter(Boolean);
  const out = words.map((w, i) => {
    if (ACRONYMS[w]) return ACRONYMS[w];
    const seen = [...text.matchAll(new RegExp(`\\b${escapeRe(w)}\\b`, "gi"))].map((m) => m[0]);
    // A word the texts also write in lower case is an ordinary word ("to", "is"), not a name.
    const proper = seen.length && !seen.includes(w.toLowerCase()) ? seen[0]! : null;
    if (proper) return proper;
    return i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  });
  return out.join(" ");
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Check-box options for the recorded events: the label in words, and what each payor requires. */
export function eventOptions(
  events: readonly string[],
  rules: EventRule[],
): { value: string; label: string }[] {
  const corpus = rules.flatMap((r) => {
    const p = (r.params ?? {}) as Record<string, unknown>;
    return [r.payorName, str(p.requires) ?? ""];
  });
  return events.map((event) => {
    const asks = rules
      .filter((r) => ((r.params ?? {}) as { event?: unknown }).event === event)
      .map((r) => {
        const req = str(((r.params ?? {}) as { requires?: unknown }).requires);
        return req ? `${r.payorName}: ${req}` : r.payorName;
      });
    const words = eventWords(event, corpus);
    return { value: event, label: asks.length ? `${words} (${[...new Set(asks)].join("; ")})` : words };
  });
}
