"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { SECTION_TEMPLATES, templateText, type SectionTemplate } from "@/lib/plan/templates";
import { Html, send } from "./actions";
import { useCelebrate } from "./celebrate";
import { requestDraft } from "./draft-request";

type Item = {
  key: string;
  label: string;
  status: "answered" | "none" | null;
  auto: boolean;
  note?: string;
  /** The BCBA's restricted-history statement: its text reaches the page for the BCBA only. */
  restricted?: boolean;
};

export function SectionCard(props: {
  planId: string;
  section: {
    key: string;
    title: string;
    state: string;
    ordinal: number;
    html: string;
    content: string;
    items: Item[];
    bcbaOnly: boolean;
    /** Conditional sections (group, school, telehealth) can be marked not applicable. */
    conditional?: boolean;
    notApplicableReason?: string | null;
    /** Set when the section needs a redraft (e.g. the plan's assessments changed). */
    redraftReason?: string | null;
    /** For an approved section: how live values differ from those frozen at approval. */
    drift?: {
      status: "unchanged" | "changed" | "not_recorded";
      changes: { key: string; label: string; old: string | null; new: string | null }[];
    } | null;
  };
  canDraft: boolean;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const { planId, section: s } = props;
  const router = useRouter();
  const celebrate = useCelebrate();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.content);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // A draft just returned, shown until the page refresh brings the saved section.
  const [fresh, setFresh] = useState<{ base: string; content: string; html: string } | null>(null);
  const showingFresh = !!fresh && fresh.base === s.content && fresh.content !== s.content;
  const shown =
    fresh && showingFresh
      ? { content: fresh.content, html: fresh.html, state: "draft" }
      : { content: s.content, html: s.html, state: s.state };
  // Optimistic item answers, so a click registers before the refresh lands.
  const [local, setLocal] = useState<Record<string, "answered" | "none">>({});
  const items = s.items.map((i) => ({ ...i, status: local[i.key] ?? i.status }));
  const base = `/api/plans/${planId}/sections/${s.key}`;
  const na = shown.state === "not_applicable";
  // Approved and not-applicable sections are closed until reopened.
  const approved = shown.state === "approved" || na;
  const openItems = items.filter((i) => i.status === null).length;
  const template = SECTION_TEMPLATES[s.key as keyof typeof SECTION_TEMPLATES] as SectionTemplate | undefined;
  const skeleton = templateText(s.key);
  const [infoOpen, setInfoOpen] = useState(false);
  const infoId = useId();
  const titleId = useId();
  const infoButton = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  // Set when the editor should take focus once it renders (after Start from template).
  const [focusEditor, setFocusEditor] = useState(false);
  useEffect(() => {
    if (focusEditor && editing && editor.current) {
      editor.current.focus();
      setFocusEditor(false);
    }
  }, [focusEditor, editing]);

  /**
   * Open the editor with the template; existing text is replaced only after a confirm.
   * Returns whether the template was applied.
   */
  function startFromTemplate(current: string): boolean {
    if (!skeleton) return false;
    if (current.trim() && !window.confirm("Replace the text in the editor with the template?")) return false;
    setText(skeleton);
    setEditing(true);
    return true;
  }

  async function call(label: string, url: string, method: string, body?: unknown) {
    setBusy(label);
    setError(null);
    setNote(null);
    const r = await send(url, method, body ?? {});
    setBusy(null);
    if (!r.ok) {
      setError(String(r.data.error ?? "Request failed"));
      return false;
    }
    if (Array.isArray(r.data.unsourcedNumbers) && r.data.unsourcedNumbers.length)
      setNote(
        `Numbers typed without a source: ${(r.data.unsourcedNumbers as string[]).join(", ")}. They will be listed in the audit.`,
      );
    // The approver's own approval (not a re-approval, repeat click, save or draft) earns a
    // celebration; the routes send progress only when this request approved the section. Marking a
    // section not applicable celebrates only when it was the last one open (the plan is finished).
    const progress = r.data.progress as { done?: unknown; total?: unknown } | undefined;
    if (typeof progress?.done === "number" && typeof progress.total === "number") {
      const finished = progress.total > 0 && progress.done === progress.total;
      if (label === "approve" || (label === "na" && finished))
        celebrate({ kind: "section", done: progress.done, total: progress.total, planId });
    }
    router.refresh();
    return true;
  }

  async function draft() {
    setBusy("draft");
    setError(null);
    setNote(null);
    const r = await requestDraft(`${base}/draft`);
    setBusy(null);
    if (!r.ok && /already being written/.test(String(r.data.error))) {
      // The first request is still running on the server: show it when it lands.
      setNote(String(r.data.error));
      setTimeout(() => router.refresh(), 20_000);
      return;
    }
    if (!r.ok) return setError(String(r.data.error ?? "Request failed"));
    if (typeof r.data.text === "string" && typeof r.data.html === "string")
      setFresh({ base: s.content, content: r.data.text, html: r.data.html });
    router.refresh();
  }

  return (
    <div className="panel" id={`section-${s.key}`} data-testid={`section-${s.key}`}>
      {/* The info button sits beside the heading, not in it, so the heading's name stays the title. */}
      <div className="section-head">
        <h2 id={titleId}>
          {s.ordinal}. {s.title}{" "}
          <span className={`badge ${na ? "na" : shown.state}`} data-testid={`state-${s.key}`}>
            {na ? "not applicable" : shown.state}
          </span>
        </h2>
        {template && !na && (
          <button
            ref={infoButton}
            type="button"
            className="info-btn"
            aria-label={`What goes in this section: ${s.title}`}
            title="What goes in this section"
            aria-expanded={infoOpen}
            aria-controls={infoId}
            data-testid={`info-${s.key}`}
            onClick={() => setInfoOpen(!infoOpen)}
          >
            i
          </button>
        )}
      </div>
      {template && !na && infoOpen && (
        <SectionInfo
          id={infoId}
          titleId={titleId}
          sectionKey={s.key}
          template={template}
          items={items}
          bcbaOnly={s.bcbaOnly}
          onStart={
            props.canEdit && !approved && skeleton
              ? () => {
                  if (!startFromTemplate(editing ? text : shown.content)) return false;
                  setInfoOpen(false);
                  setFocusEditor(true);
                  return true;
                }
              : undefined
          }
          onClose={() => {
            setInfoOpen(false);
            infoButton.current?.focus();
          }}
        />
      )}
      {shown.state === "approved" && s.drift && s.drift.status !== "unchanged" && (
        <div className="alert warn" data-testid={`drift-${s.key}`}>
          <strong>Values changed since approval.</strong>{" "}
          {s.drift.status === "not_recorded"
            ? "This section was approved before approved values were recorded."
            : "The text below shows the values you approved; export is blocked until you re-approve."}
          {s.drift.changes.length > 0 && (
            <ul className="drift-list">
              {s.drift.changes.map((c) => (
                <li key={c.key}>
                  {c.label}: <span className="old-value">{c.old ?? "not on record"}</span> →{" "}
                  <strong>{c.new ?? "no longer on record"}</strong>
                </li>
              ))}
            </ul>
          )}
          {props.canApprove && (
            <button
              data-testid={`reapprove-${s.key}`}
              disabled={!!busy}
              onClick={() => call("reapprove", `${base}/approve`, "POST", { acceptChangedValues: true })}
            >
              {busy === "reapprove" ? "Re-approving…" : "Re-approve with new values"}
            </button>
          )}
        </div>
      )}
      {s.redraftReason && !na && !showingFresh && (
        <div className="alert warn" data-testid={`redraft-${s.key}`}>
          Needs a redraft. {s.redraftReason} Redraft it with AI or edit it, then approve it.
        </div>
      )}
      {na ? (
        <p className="muted" data-testid={`na-${s.key}`}>
          Not applicable to this request{s.notApplicableReason ? `: ${s.notApplicableReason}` : ""}.
        </p>
      ) : shown.content.trim() ? (
        <Html
          className="section-body"
          html={shown.html
            .split(/\n{2,}/)
            .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
            .join("")}
        />
      ) : (
        <p className="muted">No content yet.</p>
      )}
      {!approved && (
        <div className="row">
          {props.canDraft && !s.bcbaOnly && (
            <button data-testid={`draft-${s.key}`} disabled={!!busy} onClick={() => void draft()}>
              {busy === "draft" ? "Drafting…" : shown.content ? "Redraft with AI" : "Draft with AI"}
            </button>
          )}
          {props.canEdit && (
            <button
              className="secondary"
              onClick={() => {
                setText(shown.content);
                setEditing(!editing);
              }}
            >
              {editing ? "Close editor" : "Edit"}
            </button>
          )}
        </div>
      )}
      {editing && !approved && (
        <div style={{ marginTop: 8 }}>
          <textarea
            ref={editor}
            data-testid={`editor-${s.key}`}
            aria-label={`${s.title} text`}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row">
            <button
              data-testid={`save-${s.key}`}
              disabled={!!busy}
              onClick={async () => {
                if (await call("save", base, "PUT", { content: text })) setEditing(false);
              }}
            >
              Save edits
            </button>
            {skeleton && !text.trim() && (
              <button
                type="button"
                className="secondary"
                data-testid={`template-${s.key}`}
                onClick={() => setText(skeleton)}
              >
                Start from template
              </button>
            )}
          </div>
        </div>
      )}
      {!na && (
        // The checklist opens once there is text to check it against; until then it stays out of the way.
        <details open={!approved && openItems > 0 && !!s.content.trim()}>
          <summary>
            Required items ({items.length - openItems}/{items.length} resolved)
            {!approved && openItems > 0 && (
              <span className="badge warn" style={{ marginLeft: 8 }}>
                {openItems} open
              </span>
            )}
          </summary>
          <table>
            <tbody>
              {items.map((i) => (
                <tr key={i.key}>
                  <td>
                    {i.label}
                    {i.auto && <span className="muted"> (from intake)</span>}
                    {i.restricted &&
                      (props.canEdit ? (
                        <RestrictedStatement
                          url={`${base}/items`}
                          itemKey={i.key}
                          initial={i.note ?? ""}
                          disabled={approved}
                        />
                      ) : (
                        i.status === "answered" && (
                          <div className="muted" data-testid="restricted-statement-hidden">
                            Written by the BCBA; visible to the BCBA only.
                          </div>
                        )
                      ))}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    {(["answered", "none"] as const).map((st) => (
                      <label key={st} style={{ display: "inline", fontWeight: 400, marginRight: 8 }}>
                        <input
                          type="radio"
                          name={`${s.key}-${i.key}`}
                          checked={i.status === st}
                          disabled={approved || !props.canEdit}
                          onChange={() => {
                            setLocal((l) => ({ ...l, [i.key]: st }));
                            void call("item", `${base}/items`, "POST", { itemKey: i.key, status: st });
                          }}
                        />{" "}
                        {st === "answered" ? "Addressed" : "None"}
                      </label>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        {props.canApprove && !approved && (
          <button
            data-testid={`approve-${s.key}`}
            disabled={!!busy}
            onClick={() => call("approve", `${base}/approve`, "POST")}
          >
            Approve this section
          </button>
        )}
        {props.canApprove && !approved && s.conditional && (
          <button
            className="secondary"
            data-testid={`na-button-${s.key}`}
            disabled={!!busy}
            onClick={() => {
              const reason = window.prompt("Why does this section not apply to this request?");
              if (reason?.trim()) void call("na", `${base}/not-applicable`, "POST", { reason });
            }}
          >
            Not applicable…
          </button>
        )}
        {props.canApprove && approved && (
          <button className="secondary" onClick={() => call("reopen", `${base}/reopen`, "POST")}>
            Reopen
          </button>
        )}
      </div>
      {note && <div className="alert warn">{note}</div>}
      {error && (
        <div className="error" role="alert" data-testid={`error-${s.key}`}>
          {error}
        </div>
      )}
    </div>
  );
}

/**
 * What a section must contain: its purpose, the information needed (the section's own
 * required items for this plan, so it always matches the checklist), and the fill-in template.
 */
export function SectionInfo(props: {
  id: string;
  /** The id of the section's heading, so each panel is named after its section. */
  titleId?: string;
  sectionKey: string;
  template: SectionTemplate;
  items: Item[];
  bcbaOnly: boolean;
  /** Applies the template; returns false when nothing changed (the BCBA cancelled the replace). */
  onStart?: () => boolean;
  onClose: () => void;
}) {
  const { template: t } = props;
  return (
    <div
      className="section-info"
      id={props.id}
      role="region"
      aria-label={props.titleId ? undefined : "What goes in this section"}
      aria-labelledby={props.titleId ? `${props.id}-label ${props.titleId}` : undefined}
      data-testid={`info-panel-${props.sectionKey}`}
    >
      <span id={`${props.id}-label`} hidden>
        What goes in this section:
      </span>
      <p>{t.purpose}</p>
      {props.bcbaOnly && (
        <p className="muted">
          <strong>You write this section.</strong> It is not drafted with AI.
        </p>
      )}
      <h3>Information needed</h3>
      <ul className="info-checklist" data-testid={`info-items-${props.sectionKey}`}>
        {props.items.map((i) => (
          <li key={i.key}>{i.label}</li>
        ))}
      </ul>
      <h3>Template</h3>
      <dl className="info-template">
        {t.outline.map((o) => (
          <div key={o.heading}>
            <dt>{o.heading}</dt>
            <dd>{o.prompt}</dd>
          </div>
        ))}
      </dl>
      {props.onStart && (
        <p className="muted" data-testid={`info-note-${props.sectionKey}`}>
          After you start from the template, replace each [bracketed] prompt with your own text before
          approving. Scores, hours, units, counts, and dates come from the record
          {props.bcbaOnly ? "" : ", and Draft with AI fills them in for you"}; numbers you type yourself are
          listed in the pre-submission audit.
        </p>
      )}
      <div className="row">
        {props.onStart && (
          <button
            type="button"
            data-testid={`info-template-${props.sectionKey}`}
            // The parent closes the panel and moves focus to the editor when the template is applied.
            onClick={() => props.onStart?.()}
          >
            Start from template
          </button>
        )}
        <button type="button" className="secondary" onClick={props.onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** The BCBA's restricted-history statement (BCBA only; the AI only learns that one exists). */
function RestrictedStatement(props: { url: string; itemKey: string; initial: string; disabled: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div style={{ marginTop: 6 }} data-testid="restricted-statement">
      <textarea
        aria-label="Restricted history statement (BCBA only)"
        placeholder="Statement for restricted history, shown to the BCBA only (and in the exported packet)"
        value={text}
        disabled={props.disabled || busy}
        onChange={(e) => setText(e.target.value)}
        rows={3}
      />
      {!props.disabled && text !== props.initial && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await send(props.url, "POST", {
              itemKey: props.itemKey,
              status: text.trim() ? "answered" : null,
              ...(text.trim() ? { note: text.trim() } : {}),
            });
            setBusy(false);
            if (!r.ok) return setError(String(r.data.error ?? "Could not save the statement"));
            router.refresh();
          }}
        >
          Save statement
        </button>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
