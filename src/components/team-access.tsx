"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { send } from "./actions";
import { RecordForm, type FieldSpec } from "./record-form";
import { RowMenu } from "./row-menu";
import { StartViewAs } from "./view-as";

/** What the server returns after creating an invite or recovery link. */
type Delivery = { link?: string; expiresInHours?: number };

function Modal(props: { title: string; onClose: () => void; children: ReactNode; testId?: string }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        data-testid={props.testId}
      >
        <div className="modal-head">
          <h3>{props.title}</h3>
          <button type="button" className="icon-btn" aria-label="Close" onClick={props.onClose}>
            ×
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

/**
 * The link, shown once. Only where this site sends no email (the demo, local development); in
 * production the server never returns it and the person gets it by email.
 */
function OneTimeLink(props: { link: string; kind: "invite" | "recovery"; who: string; hours?: number }) {
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const input = useRef<HTMLInputElement>(null);
  const what = props.kind === "invite" ? "invite link" : "sign-in link";
  return (
    <div data-testid="one-time-link">
      <p>
        <strong>This site sends no email,</strong> so copy this {what} and give it to {props.who} yourself. It
        works once{props.hours ? ` and expires in ${props.hours} hours` : ""}, and you won&apos;t see it
        again.
      </p>
      <input
        ref={input}
        readOnly
        value={props.link}
        aria-label={`${props.kind === "invite" ? "Invite" : "Sign-in"} link for ${props.who}`}
        data-testid="link-value"
        style={{ width: "100%" }}
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="row" style={{ marginTop: 8 }}>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(props.link);
              setCopied("yes");
            } catch {
              // No clipboard (a plain-http site, or permission denied): select the link to copy by hand.
              setCopied("failed");
              input.current?.focus();
              input.current?.select();
            }
          }}
        >
          {copied === "yes" ? "Copied" : `Copy ${what}`}
        </button>
      </div>
      {copied === "failed" && (
        <p className="error" role="alert" data-testid="copy-failed">
          Couldn&apos;t copy. The link above is selected: copy it yourself (Ctrl+C, or ⌘C on a Mac) before you
          close this.
        </p>
      )}
      <p className="muted">
        In production the link is emailed to the person and is never shown to you, so no one at the practice
        ever holds a working sign-in for someone else.
      </p>
    </div>
  );
}

function Delivered(props: { delivery: Delivery; kind: "invite" | "recovery"; who: string; email: string }) {
  return props.delivery.link ? (
    <OneTimeLink
      link={props.delivery.link}
      kind={props.kind}
      who={props.who}
      hours={props.delivery.expiresInHours}
    />
  ) : (
    <p role="status">
      {props.kind === "invite" ? "Invite" : "Sign-in link"} emailed to {props.email}. It works once
      {props.delivery.expiresInHours ? ` and expires in ${props.delivery.expiresInHours} hours` : ""}.
    </p>
  );
}

/** "Add a team member": invites by link (the admin never sets a password for someone else). */
export function AddMember(props: { roles: { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<{ delivery: Delivery; name: string; email: string } | null>(null);
  const [form, setForm] = useState(0);
  const fields: FieldSpec[] = [
    { name: "name", label: "Name" },
    { name: "email", label: "Email", type: "email" },
    { name: "role", label: "Role", type: "select", options: props.roles },
  ];
  return (
    <div>
      <button type="button" data-testid="add-member" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Add a team member"}
      </button>
      {open && (
        <div className="panel">
          <p className="muted" style={{ marginTop: 0 }}>
            They get a link to choose their own password and set up their authenticator app.
          </p>
          <RecordForm
            key={form}
            url="/api/settings/members"
            fields={fields}
            submitLabel="Send invite"
            testId="member-form"
            onSaved={(data) => {
              setSent({ delivery: data as Delivery, name: String(data.name), email: String(data.email) });
              setOpen(false);
              setForm(form + 1);
            }}
          />
        </div>
      )}
      {sent && (
        <Modal title={`Invite: ${sent.name}`} onClose={() => setSent(null)} testId="invite-dialog">
          <Delivered delivery={sent.delivery} kind="invite" who={sent.name} email={sent.email} />
        </Modal>
      )}
    </div>
  );
}

/** The step-up dialog behind "Reset sign-in…": the BCBA's own current code, then the link. */
function ResetSignIn(props: { url: string; name: string; email: string; close: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Delivery | null>(null);
  if (done)
    return (
      <div>
        <Delivered delivery={done} kind="recovery" who={props.name} email={props.email} />
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="secondary" onClick={props.close}>
            Done
          </button>
        </div>
      </div>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const f = new FormData(e.currentTarget);
        const r = await send(props.url, "POST", { code: String(f.get("code") ?? "").trim() });
        setBusy(false);
        if (!r.ok) return setError(String(r.data.error ?? "Could not reset the sign-in"));
        setDone(r.data as Delivery);
        router.refresh();
      }}
    >
      <p style={{ marginTop: 0 }}>
        Use this when {props.name} has lost their phone or forgotten their password, and you have checked it
        is really them asking. Their password and authenticator stop working now, they are signed out
        everywhere, and they get a one-time link to set both up again.
      </p>
      <label htmlFor="step-up-code">Your own authenticator code, to confirm it&apos;s you</label>
      <input
        id="step-up-code"
        name="code"
        inputMode="numeric"
        pattern="\d{6}"
        autoComplete="one-time-code"
        required
      />
      <div className="row" style={{ marginTop: 8 }}>
        <button disabled={busy} className="danger">
          {busy ? "Resetting…" : "Reset sign-in"}
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

/**
 * "Resend invite…": a new link; the previous one stops working. The page refreshes only when this
 * dialog closes (refreshOnClose): the new link replaces the invite's row, and refreshing first would
 * unmount the dialog before the one-time link could be copied.
 */
function ResendInvite(props: { url: string; name: string; email: string; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Delivery | null>(null);
  if (done)
    return (
      <div data-testid="resend-result">
        <Delivered delivery={done} kind="invite" who={props.name} email={props.email} />
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="secondary" onClick={props.close}>
            Done
          </button>
        </div>
      </div>
    );
  return (
    <div>
      <p style={{ marginTop: 0 }}>
        Send {props.name} a new invite link at {props.email}? The link they have now stops working.
      </p>
      <div className="row">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await send(props.url, "POST", {});
            setBusy(false);
            if (!r.ok) return setError(String(r.data.error ?? "Could not resend the invite"));
            setDone(r.data as Delivery);
          }}
        >
          {busy ? "Sending…" : "Send new link"}
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

type Caseload = {
  name: string;
  clients: { clientId: string; name: string; caseRole: string | null }[];
  candidates: { membershipId: string; name: string; role: string }[];
};

/**
 * "Remove from practice…": lists the person's clients, each with who takes it over (or "Leave for
 * later": the client then shows "Needs a care team" to admins). No reason is asked. They are signed
 * out everywhere at once; their past work stays under their name.
 */
function RemoveMember(props: {
  base: string;
  name: string;
  close: () => void;
  roleLabel: (r: string) => string;
}) {
  const router = useRouter();
  const [load, setLoad] = useState<Caseload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    void send(`${props.base}/caseload`, "GET").then((r) => {
      if (!live) return;
      if (!r.ok) return setError(String(r.data.error ?? "Could not load their clients"));
      setLoad(r.data as unknown as Caseload);
    });
    return () => {
      live = false;
    };
  }, [props.base]);
  if (!load && !error) return <p className="muted">Loading their clients…</p>;
  return (
    <form
      data-testid="remove-member"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const reassign = Object.fromEntries(
          (load?.clients ?? []).map((c) => [c.clientId, choice[c.clientId] || null]),
        );
        const r = await send(`${props.base}/remove`, "POST", { reassign });
        setBusy(false);
        if (!r.ok) return setError(String(r.data.error ?? "Could not remove them"));
        props.close();
        router.refresh();
      }}
    >
      <p style={{ marginTop: 0 }}>
        {props.name} will be signed out everywhere right away and lose access to the practice. Everything they
        did stays in the record under their name.
      </p>
      {load && load.clients.length > 0 ? (
        <>
          <p>Who takes over each of their clients?</p>
          <table>
            <tbody>
              {load.clients.map((c) => (
                <tr key={c.clientId} data-testid="reassign-row">
                  <td>{c.name}</td>
                  <td>
                    <select
                      className="inline-select"
                      aria-label={`Who takes over ${c.name}`}
                      value={choice[c.clientId] ?? ""}
                      onChange={(e) => setChoice({ ...choice, [c.clientId]: e.target.value })}
                    >
                      <option value="">Leave for later</option>
                      {load.candidates.map((m) => (
                        <option key={m.membershipId} value={m.membershipId}>
                          {m.name} ({props.roleLabel(m.role)})
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">
            A client left for later shows &quot;Needs a care team&quot; on the caseload until someone is
            assigned.
          </p>
        </>
      ) : (
        load && <p className="muted">They aren&apos;t on any client&apos;s care team.</p>
      )}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="danger" disabled={busy || !load} data-testid="remove-member-confirm">
          {busy ? "Removing…" : `Remove ${props.name}`}
        </button>
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </form>
  );
}

/**
 * The ⋯ menu for a member: view as (admins, read only), reset sign-in (BCBA, not their own), unlock
 * when locked, remove (with reassignment of their clients).
 */
export function MemberMenu(props: {
  id: string;
  name: string;
  email: string;
  locked: boolean;
  canReset: boolean;
  /** Offered only when this admin may view as them (see src/lib/auth/view-as.ts). */
  canViewAs: boolean;
  viewAsMinutes: number;
  roleLabels: Record<string, string>;
}) {
  const base = `/api/settings/members/${props.id}`;
  return (
    <RowMenu
      name={props.name}
      actions={[
        ...(props.canViewAs
          ? [
              {
                label: "View as…",
                title: `View as ${props.name} (read only)`,
                content: () => (
                  <StartViewAs membershipId={props.id} name={props.name} maxMinutes={props.viewAsMinutes} />
                ),
              },
            ]
          : []),
        ...(props.canReset
          ? [
              {
                label: "Reset sign-in…",
                title: `Reset sign-in: ${props.name}`,
                content: (close: () => void) => (
                  <ResetSignIn url={`${base}/reset`} name={props.name} email={props.email} close={close} />
                ),
              },
            ]
          : []),
        ...(props.locked
          ? [
              {
                label: "Unlock sign-in",
                request: {
                  url: `${base}/unlock`,
                  confirm: `Unlock ${props.name}'s sign-in now? They still need their password and authenticator.`,
                },
              },
            ]
          : []),
        {
          label: "Remove from practice…",
          title: `Remove ${props.name} from the practice`,
          content: (close: () => void) => (
            <RemoveMember
              base={base}
              name={props.name}
              close={close}
              roleLabel={(r) => props.roleLabels[r] ?? r}
            />
          ),
        },
      ]}
    />
  );
}

/** The admin add-on as a checkbox. The last admin's box is locked (someone must stay admin). */
export function AdminToggle(props: { url: string; name: string; isAdmin: boolean; lastAdmin: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span>
      <label
        className="inline-check"
        title={props.lastAdmin ? "The practice needs at least one admin" : undefined}
      >
        <input
          type="checkbox"
          aria-label={`Admin: ${props.name}`}
          checked={props.isAdmin}
          disabled={busy || props.lastAdmin}
          onChange={async (e) => {
            const on = e.target.checked;
            const q = on
              ? `Make ${props.name} an admin? Admins see every client and can change any client, the team, and practice settings.`
              : `Remove admin from ${props.name}?`;
            if (!window.confirm(q)) return;
            setBusy(true);
            setError(null);
            const r = await send(props.url, "PATCH", { isAdmin: on });
            setBusy(false);
            if (!r.ok) setError(String(r.data.error ?? "Could not change admin"));
            router.refresh();
          }}
        />{" "}
        Admin
      </label>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </span>
  );
}

/**
 * Settings > Team on the Solo plan: one account, so no invites. Instead of "Add a team member", the
 * upgrade prompt: a button where this deployment allows self-serve upgrades (local, the demo),
 * "contact us" elsewhere (production, until billing exists).
 */
export function UpgradePrompt(props: { selfServe: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="panel" data-testid="upgrade-prompt">
      <h3 style={{ marginTop: 0 }}>Upgrade to Organization to add your team</h3>
      <p>
        Your practice is on the Solo plan: one account, and you are the whole care team for every client. The
        Organization plan adds team members (BCaBAs, RBTs, office staff), care teams, and admins.
      </p>
      {props.selfServe ? (
        <button
          type="button"
          data-testid="upgrade-plan"
          disabled={busy}
          onClick={async () => {
            if (!window.confirm("Move this practice to the Organization plan?")) return;
            setBusy(true);
            setError(null);
            const r = await send("/api/settings/plan", "POST", {});
            setBusy(false);
            if (!r.ok) return setError(String(r.data.error ?? "Could not upgrade"));
            router.refresh();
          }}
        >
          {busy ? "Upgrading…" : "Upgrade to Organization"}
        </button>
      ) : (
        <p data-testid="upgrade-contact">
          <strong>Contact us to upgrade.</strong> We&apos;ll move your practice to the Organization plan.
        </p>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** The ⋯ menu for a pending invite: resend (new link) or revoke. */
export function InviteMenu(props: { id: string; name: string; email: string }) {
  const base = `/api/settings/invites/${props.id}`;
  return (
    <RowMenu
      name={`invite for ${props.name}`}
      actions={[
        {
          label: "Resend invite…",
          title: `Resend invite: ${props.name}`,
          refreshOnClose: true,
          content: (close: () => void) => (
            <ResendInvite url={`${base}/resend`} name={props.name} email={props.email} close={close} />
          ),
        },
      ]}
      remove={{
        url: base,
        label: "Revoke invite",
        confirm: `Revoke the invite for ${props.name}? The link stops working.`,
      }}
    />
  );
}
