"use client";

import { useEffect, useState } from "react";
import { send } from "./actions";

/**
 * The banner shown on every page while an admin views the app as someone. Exit ends it; when the
 * fixed time runs out the page reloads (the server has already ended it by then).
 */
export function ViewAsBanner(props: { name: string; role: string; endsAt: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ms = new Date(props.endsAt).getTime() - Date.now();
    const t = setTimeout(() => window.location.reload(), Math.max(1000, ms + 1000));
    return () => clearTimeout(t);
  }, [props.endsAt]);
  return (
    <div className="view-as-banner" role="status" data-testid="view-as-banner">
      <span>
        <strong>
          Viewing as {props.name} ({props.role}) — read only
        </strong>
        <span className="view-as-note">
          {" "}
          You see exactly what they see. Nothing can be changed, and everything you open is logged under your
          name.
        </span>
      </span>
      <button
        type="button"
        className="secondary small"
        data-testid="view-as-exit"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await send("/api/view-as", "DELETE");
          if (!r.ok) {
            setBusy(false);
            return setError(String(r.data.error ?? "Could not exit"));
          }
          window.location.assign("/settings");
        }}
      >
        {busy ? "Exiting…" : "Exit"}
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** The dialog behind a member's "View as…": what it means, then start (a full reload into their view). */
export function StartViewAs(props: { membershipId: string; name: string; maxMinutes: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <p style={{ marginTop: 0 }}>
        See the app exactly as {props.name} sees it: the same clients, menus and pages. It&apos;s read only,
        so nothing can be changed, and it ends when you press Exit, sign out, or after {props.maxMinutes}{" "}
        minutes. Every page you open is recorded in the audit log under your own name.
      </p>
      <div className="row">
        <button
          type="button"
          data-testid="view-as-start"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const r = await send("/api/view-as", "POST", { membershipId: props.membershipId });
            if (!r.ok) {
              setBusy(false);
              return setError(String(r.data.error ?? "Could not start"));
            }
            window.location.assign("/");
          }}
        >
          {busy ? "Starting…" : `View as ${props.name}`}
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
