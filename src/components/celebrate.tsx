"use client";

import Link from "next/link";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { pickCelebration, type Celebration, type CelebrationEvent } from "@/lib/celebrate";
import { send } from "./actions";
import styles from "./celebrate.module.css";

/** How long a toast stays up (a toast with a next step stays a little longer). Paused while hovered or focused. */
const HIDE_MS = 4000;
const HIDE_WITH_LINK_MS = 8000;
/** The burst's length; matches the animation in celebrate.module.css. */
const BURST_MS = 1100;

type Ctx = {
  /** Celebrate the signed-in person's own completion (a no-op when they turned celebrations off). */
  celebrate: (e: CelebrationEvent) => void;
  enabled: boolean;
  setEnabled: (on: boolean) => void;
};

const CelebrationContext = createContext<Ctx>({ celebrate: () => {}, enabled: false, setEnabled: () => {} });

/** For components that finish work: `const celebrate = useCelebrate(); ... celebrate({ kind: "export" })`. */
export function useCelebrate() {
  return useContext(CelebrationContext).celebrate;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const COLORS = ["#009b3a", "#fed100", "#0b0b0b", "#7fd19b", "#d9b200"];

/** Confetti pieces with their own direction, spin and color (CSS custom properties drive the animation). */
function pieces(n: number, seed: number, up: boolean) {
  return Array.from({ length: n }, (_, i) => {
    const angle = (Math.PI * 2 * i) / n + ((seed * 7 + i * 13) % 10) / 20;
    const dist = 60 + ((seed + i * 37) % 60);
    return {
      x: Math.round(Math.cos(angle) * dist),
      // The small burst rises from the toast; the big one spreads every way.
      y: Math.round(up ? -Math.abs(Math.sin(angle)) * dist - 20 : Math.sin(angle) * dist - 30),
      r: ((seed + i * 53) % 360) - 180,
      c: COLORS[i % COLORS.length],
      d: (i % 4) * 30,
    };
  });
}

/**
 * Holds the signed-in person's celebrations preference and shows the toast. Lives in the root
 * layout, so a toast survives the page refresh or navigation that follows a completion.
 */
export function CelebrationProvider(props: { enabled: boolean; children: ReactNode }) {
  const [enabled, setEnabled] = useState(props.enabled);
  useEffect(() => setEnabled(props.enabled), [props.enabled]);
  const [toast, setToast] = useState<(Celebration & { id: number }) | null>(null);
  const [burst, setBurst] = useState<{ id: number; big: boolean } | null>(null);
  const previous = useRef<string | null>(null);
  const counter = useRef(0);
  const [paused, setPaused] = useState(false);

  const celebrate = useCallback(
    (e: CelebrationEvent) => {
      if (!enabled) return;
      const c = pickCelebration(e, previous.current);
      previous.current = c.message;
      const id = ++counter.current;
      setToast({ ...c, id });
      setPaused(false);
      setBurst(prefersReducedMotion() ? null : { id, big: c.big });
    },
    [enabled],
  );

  // Hide the toast after a few seconds, unless the person is hovering over or focused in it.
  useEffect(() => {
    if (!toast || paused) return;
    const t = window.setTimeout(() => setToast(null), toast.link ? HIDE_WITH_LINK_MS : HIDE_MS);
    return () => window.clearTimeout(t);
  }, [toast, paused]);
  useEffect(() => {
    if (!burst) return;
    const t = window.setTimeout(() => setBurst(null), BURST_MS + 200);
    return () => window.clearTimeout(t);
  }, [burst]);
  useEffect(() => {
    if (!toast) return;
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && setToast(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toast]);

  const value = useMemo(() => ({ celebrate, enabled, setEnabled }), [celebrate, enabled]);
  const turnOff = async () => {
    setToast(null);
    setEnabled(false);
    const r = await send("/api/me/preferences", "PUT", { showCelebrations: false });
    if (!r.ok) setEnabled(true);
  };

  return (
    <CelebrationContext.Provider value={value}>
      {props.children}
      <div className={styles.region} data-testid="celebration-region">
        {toast && (
          <div
            key={toast.id}
            className={`${styles.toast}${toast.big ? ` ${styles.big}` : ""}`}
            data-testid="celebration"
            data-milestone={toast.milestone ?? undefined}
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <span className={styles.icon} aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="11" fill="currentColor" />
                <path
                  d="M7 12.5l3.2 3.2L17 9"
                  stroke="#fff"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <div className={styles.body}>
              {/* Announced politely: the words only, not the buttons. */}
              <div role="status" aria-live="polite" aria-atomic="true" className={styles.words}>
                <strong className={styles.message} data-testid="celebration-message">
                  {toast.message}
                </strong>
                {toast.progress && (
                  <span className={styles.progress} data-testid="celebration-progress">
                    {toast.progress}
                  </span>
                )}
              </div>
              <span className={styles.actions}>
                {toast.link && (
                  <Link href={toast.link.href} className={`btn ${styles.cta}`} data-testid="celebration-link">
                    {toast.link.label}
                  </Link>
                )}
                <button
                  type="button"
                  className={styles.linkish}
                  onClick={turnOff}
                  data-testid="celebration-off"
                >
                  Turn off celebrations
                </button>
              </span>
            </div>
            <button
              type="button"
              className={styles.close}
              aria-label="Dismiss"
              onClick={() => setToast(null)}
              data-testid="celebration-dismiss"
            >
              ×
            </button>
          </div>
        )}
      </div>
      {burst && (
        <div
          key={burst.id}
          className={`${styles.burst}${burst.big ? ` ${styles.burstBig}` : ""}`}
          aria-hidden="true"
          data-testid="celebration-burst"
        >
          {pieces(burst.big ? 36 : 16, burst.id, !burst.big).map((p, i) => (
            <span
              key={i}
              className={styles.piece}
              style={
                {
                  "--x": `${burst.big ? p.x * 2.2 : p.x}px`,
                  "--y": `${burst.big ? p.y * 2.2 : p.y}px`,
                  "--r": `${p.r}deg`,
                  "--d": `${p.d}ms`,
                  background: p.c,
                } as CSSProperties
              }
            />
          ))}
        </div>
      )}
    </CelebrationContext.Provider>
  );
}

/** The "Show celebrations" switch: saved for this person on the server, so it holds on every device. */
export function CelebrationsToggle(props: { initial: boolean }) {
  const ctx = useContext(CelebrationContext);
  const [on, setOn] = useState(props.initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <div>
      <label style={{ fontWeight: 400, display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="checkbox"
          data-testid="show-celebrations"
          checked={on}
          disabled={busy}
          onChange={async (e) => {
            const next = e.target.checked;
            // Shown at once; put back if the save fails.
            setOn(next);
            setBusy(true);
            setError(null);
            setSaved(false);
            const r = await send("/api/me/preferences", "PUT", { showCelebrations: next });
            setBusy(false);
            if (!r.ok) {
              setOn(!next);
              return setError(String(r.data.error ?? "Could not save"));
            }
            ctx.setEnabled(next);
            setSaved(true);
          }}
        />
        Show celebrations
      </label>
      <p className="muted" style={{ margin: "4px 0 0" }}>
        A short note of encouragement when you approve a section, confirm imported scores, approve the last
        goal, or export a packet. Saved to your account, so it applies on every device.
      </p>
      <span role="status" className="muted">
        {saved ? "Saved." : ""}
      </span>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
