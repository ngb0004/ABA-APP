/**
 * A small API for how-to video tours. A tour drives the real app with Playwright while on-screen
 * captions explain what is happening and why; the captions double as the video's WebVTT track.
 *
 * Everything drawn by the tour (caption bar, pointer, highlight, title and end cards) lives in a
 * shadow-DOM overlay with pointer-events: none, so it never intercepts a click and never picks up
 * the app's styles. The overlay state is kept here, in Node, and the page asks for it on every load
 * (addInitScript + an exposed function), so captions and the pointer survive full page navigations.
 *
 * See tutorials/README.md for how to write a tour and the caption style guide.
 */
import type { BrowserContext, Locator, Page } from "playwright";
import { tutorialByKey, type TutorialSection } from "./manifest";
import { endSpeech, titleSpeech, type Clip, type Narrator } from "./narration";
import { speechText } from "./speech";

/** A caption (or card) on screen, and the narrator's clip that starts with it. */
export type Cue = { startMs: number; endMs: number; text: string; clip?: Clip };

type OverlayState = {
  caption: string | null;
  cursor: { x: number; y: number } | null;
  card: { kind: "title" | "end"; title: string; body: string; foot: string } | null;
};

/** What a tour module exports (via defineTour). */
export type TourDef = TutorialSection & {
  /**
   * Who is signed in when the video starts (an email from tutorials/auth.ts USERS), or null to
   * start signed out. The recorder signs this person in off camera.
   */
  as: string | null;
  /** First page of the video (shown under the title card). */
  start: string;
  /** True while the tour is a placeholder: `pnpm videos:record` (all) skips it. */
  pending?: boolean;
  run(t: Tour): Promise<void>;
};

export function defineTour(
  def: { key: string } & Pick<TourDef, "as" | "start" | "run" | "pending">,
): TourDef {
  const section = tutorialByKey(def.key);
  if (!section) throw new Error(`Tour "${def.key}" is not in tutorials/manifest.ts`);
  return { ...section, ...def };
}

/** Reading time for a caption: about 60 ms per character, never under 2.5 seconds. */
export const readingMs = (text: string) => Math.max(2500, Math.round(text.length * 60));

/**
 * How long a caption (or card) stays up: its reading time, and never less than the narrator needs
 * to finish speaking it plus 0.4 s, so the voice is never cut off and the screen never moves on
 * mid-sentence.
 */
export const holdMs = (minMs: number, clipMs?: number) =>
  Math.max(minMs, clipMs === undefined ? 0 : Math.ceil(clipMs) + NARRATION_TAIL_MS);
export const NARRATION_TAIL_MS = 400;

/** Two lines of 26px text across the caption bar. Longer captions must be split. */
export const CAPTION_MAX_CHARS = 150;

const CARD_MS = 5000;

export class Tour {
  readonly cues: Cue[] = [];
  /** Wall-clock time the page (and so the video) started. */
  t0 = Date.now();
  /** Milliseconds of blank lead-in to cut from the front of the video. */
  leadMs = 0;
  private state: OverlayState = { caption: null, cursor: null, card: null };
  private open: { startMs: number; minEndMs: number; text: string; clip?: Clip } | null = null;
  /** When the page first drew the title card, and when the end card went up (wall clock, from t0). */
  titleShownMs: number | null = null;
  endShownMs: number | null = null;

  /** Speaks every caption when set (the recorder sets it); without it the tour is silent. */
  narrator: Narrator | null = null;

  constructor(
    readonly page: Page,
    readonly def: TourDef,
  ) {}

  /** Installs the overlay on every page of this context. Call before the page is created. */
  static async install(context: BrowserContext, getState: () => OverlayState) {
    await context.exposeFunction("__tourState", () => getState());
    // tsx keeps function names with a __name() helper that does not exist in the page: stub it.
    await context.addInitScript({
      content: `var __name = (f) => f;\n(${overlayInit.toString()})(${JSON.stringify(OVERLAY_CSS)});`,
    });
  }

  /** The state the page reads on load (wired up by the recorder through install()). */
  overlayState = () => {
    if (this.state.card?.kind === "title" && this.titleShownMs === null) this.titleShownMs = this.now();
    return this.state;
  };

  private now() {
    return Date.now() - this.t0;
  }

  private async render() {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.page.evaluate((s) => (window as TourWindow).__tourRender?.(s), this.state);
        return;
      } catch {
        // The page was navigating: the init script draws the current state once the new page loads.
        await this.page.waitForLoadState("domcontentloaded").catch(() => {});
      }
    }
  }

  private closeCue() {
    if (this.open) {
      const { startMs, text, clip } = this.open;
      this.cues.push({ startMs, endMs: this.now(), text, ...(clip ? { clip } : {}) });
      this.open = null;
    }
  }

  /** Every caption stays up for at least its reading time, even if the tour moves on quickly. */
  private async settle() {
    const left = this.open ? this.open.minEndMs - this.now() : 0;
    if (left > 0) await this.pause(left);
  }

  private clipFor(spoken: string): Clip | undefined {
    return this.narrator?.clip(spoken);
  }

  /** Waits without doing anything (let the viewer look). */
  async pause(ms: number) {
    await this.page.waitForTimeout(ms);
  }

  /**
   * Shows a caption, speaks it, and waits until it has been read and spoken. The caption stays up
   * while the next actions happen, until the next caption replaces it (or clearCaption()). Pass
   * { wait: false } to carry on at once (for example to type while the narrator talks); the caption
   * still stays up for its full time. `say` is what the narrator speaks instead of the caption, when
   * the spoken form should differ (tutorials/speech.ts already handles abbreviations and dates).
   */
  async caption(text: string, opts: { wait?: boolean; extraMs?: number; say?: string } = {}) {
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length > CAPTION_MAX_CHARS)
      throw new Error(
        `Caption is ${clean.length} characters (max ${CAPTION_MAX_CHARS}); split it: "${clean}"`,
      );
    if (/\d{6}/.test(clean)) throw new Error("Captions must not show codes or long numbers");
    // The clip is ready before the caption goes up (normally it was spoken before recording began).
    const clip = this.clipFor(speechText(opts.say ?? clean));
    await this.settle();
    this.closeCue();
    this.state.caption = clean;
    await this.render();
    const startMs = this.now();
    const hold = holdMs(readingMs(clean), clip?.durationMs);
    this.open = { startMs, minEndMs: startMs + hold, text: clean, clip };
    if (opts.wait !== false) await this.pause(hold + (opts.extraMs ?? 0));
  }

  async clearCaption() {
    await this.settle();
    this.closeCue();
    this.state.caption = null;
    await this.render();
  }

  /** Goes to an app path. The overlay comes back by itself on the new page. */
  async goto(path: string) {
    await this.page.goto(path);
    await this.page.waitForLoadState("networkidle").catch(() => {});
    await this.render();
  }

  /** Opens the first page under the title card and holds the card; the video starts here. */
  async begin() {
    this.state.card = {
      kind: "title",
      title: this.def.title,
      body: this.def.summary,
      foot: "Yoma how-to video · fictional clients only",
    };
    const clip = this.clipFor(titleSpeech(this.def.title, this.def.summary));
    await this.page.goto(this.def.start);
    await this.page.waitForLoadState("networkidle").catch(() => {});
    await this.render();
    this.titleShownMs ??= this.now();
    this.leadMs = Math.max(0, this.titleShownMs - 100);
    const titleText = `${this.def.title}. ${this.def.summary}`;
    this.open = { startMs: this.titleShownMs, minEndMs: 0, text: titleText, clip };
    // Long enough to read (and hear) the whole card, never under CARD_MS. The narrator starts when
    // the card first shows, which may be before this point: hold from that moment.
    const shownFor = this.now() - this.titleShownMs;
    await this.pause(
      Math.max(CARD_MS, readingMs(titleText) + 500, holdMs(0, clip?.durationMs) + 300) - shownFor,
    );
    this.closeCue();
    this.state.card = null;
    await this.render();
    await this.pause(700);
  }

  /**
   * Shows the end card. `recap` is one short sentence on what the viewer can now do. The narrator
   * says "That's it." and the recap (or `say`, when the spoken recap should differ).
   */
  async finish(recap: string, opts: { say?: string } = {}) {
    const clip = this.clipFor(endSpeech(opts.say ?? recap));
    await this.clearCaption();
    this.state.card = {
      kind: "end",
      title: "That's it",
      body: recap,
      foot: "Find every how-to video under Help in the menu.",
    };
    this.state.cursor = null;
    await this.render();
    this.endShownMs = this.now();
    const endText = `That's it. ${recap} Find every how-to video under Help in the menu.`;
    this.open = { startMs: this.endShownMs, minEndMs: 0, text: endText, clip };
    // Long enough to read (and hear) the whole card, never under CARD_MS.
    await this.pause(Math.max(CARD_MS, readingMs(endText) + 500, holdMs(0, clip?.durationMs) + 300));
    this.closeCue();
  }

  /** Moves the pointer to an element and outlines it, without clicking. */
  async point(target: Locator, opts: { holdMs?: number } = {}) {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    if (!box) throw new Error("point(): element is not visible");
    const x = Math.round(box.x + Math.min(box.width / 2, 60));
    const y = Math.round(box.y + box.height / 2);
    this.state.cursor = { x, y };
    await this.render();
    await this.page.mouse.move(x, y, { steps: 12 });
    await this.pause(650);
    await this.page.evaluate((b) => (window as TourWindow).__tourHighlight?.(b), {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    });
    await this.pause(opts.holdMs ?? 700);
  }

  /** Points at an element, then clicks it (with a small click ripple). */
  async click(target: Locator, opts: { holdMs?: number } = {}) {
    await this.point(target, opts);
    await this.page.evaluate(() => (window as TourWindow).__tourRipple?.()).catch(() => {});
    await target.click();
    await this.page.waitForLoadState("networkidle").catch(() => {});
    await this.pause(500);
  }

  /** Points at a field, clicks into it and types at human speed. Password fields stay masked. */
  async typeSlow(target: Locator, text: string, opts: { delayMs?: number } = {}) {
    await this.point(target, { holdMs: 300 });
    await target.click();
    await target.pressSequentially(text, { delay: opts.delayMs ?? 70 });
    await this.pause(400);
  }

  /** Scrolls the page smoothly by `dy` pixels (positive is down). */
  async scrollBy(dy: number) {
    await this.page.evaluate((d) => window.scrollBy({ top: d, behavior: "smooth" }), dy);
    await this.pause(900);
  }

  /** Closes the last cue (the recorder calls this when the tour ends). */
  end() {
    this.closeCue();
  }
}

/**
 * Formats cues as WebVTT. `toVideoMs` maps a cue time (wall clock from t0) to the trimmed video's
 * timeline; by default cues are only shifted by `offsetMs`.
 */
export function toVtt(cues: Cue[], offsetMs: number, toVideoMs = (ms: number) => ms - offsetMs): string {
  const ts = (ms: number) => {
    const v = Math.max(0, Math.round(ms));
    const h = Math.floor(v / 3_600_000);
    const m = Math.floor((v % 3_600_000) / 60_000);
    const s = Math.floor((v % 60_000) / 1000);
    const f = v % 1000;
    const p = (n: number, w = 2) => String(n).padStart(w, "0");
    return `${p(h)}:${p(m)}:${p(s)}.${p(f, 3)}`;
  };
  const body = cues
    .filter((c) => c.endMs > c.startMs)
    .map((c, i) => `${i + 1}\n${ts(toVideoMs(c.startMs))} --> ${ts(toVideoMs(c.endMs))}\n${c.text}\n`)
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

const OVERLAY_CSS = `
  :host { all: initial; }
  .wrap { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;
    font-family: Poppins, "Segoe UI", system-ui, sans-serif; }
  .cap { position: absolute; left: 50%; bottom: 26px; transform: translateX(-50%);
    max-width: 1100px; width: max-content; box-sizing: border-box; padding: 14px 26px;
    background: rgba(12, 12, 12, 0.92); color: #fff; font-size: 26px; line-height: 1.38;
    font-weight: 500; border-radius: 14px; text-align: center; box-shadow: 0 6px 24px rgba(0,0,0,.35);
    border: 2px solid #f2c230; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
    overflow: hidden; opacity: 0; transition: opacity 320ms ease; }
  .cap.on { opacity: 1; }
  .cur { position: absolute; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%;
    border: 4px solid #f2c230; box-shadow: 0 0 0 2px rgba(0,0,0,.65), inset 0 0 0 2px rgba(0,0,0,.35);
    background: rgba(242, 194, 48, 0.25); transition: left 600ms ease, top 600ms ease, opacity 300ms;
    opacity: 0; box-sizing: border-box; }
  .cur.on { opacity: 1; }
  .cur::after { content: ""; position: absolute; left: 50%; top: 50%; width: 6px; height: 6px;
    margin: -3px 0 0 -3px; border-radius: 50%; background: #111; }
  .hl { position: absolute; border: 3px solid #f2c230; border-radius: 8px;
    box-shadow: 0 0 0 3px rgba(0,0,0,.55), 0 0 18px 4px rgba(242,194,48,.55);
    opacity: 0; transition: opacity 250ms ease; box-sizing: border-box; }
  .hl.on { opacity: 1; }
  .rip { position: absolute; width: 30px; height: 30px; margin: -15px 0 0 -15px; border-radius: 50%;
    border: 3px solid #f2c230; animation: rip 520ms ease-out forwards; box-sizing: border-box; }
  @keyframes rip { from { transform: scale(1); opacity: 1; } to { transform: scale(2.6); opacity: 0; } }
  .card { position: absolute; inset: 0; background: #111; color: #fff; display: flex;
    flex-direction: column; align-items: center; justify-content: center; text-align: center;
    padding: 60px 120px; box-sizing: border-box; opacity: 0; transition: opacity 450ms ease; }
  .card.on { opacity: 1; transition: none; }
  .card .kick { color: #f2c230; font-size: 22px; letter-spacing: .08em; text-transform: uppercase;
    font-weight: 600; margin-bottom: 18px; }
  .card h1 { font-size: 46px; line-height: 1.2; margin: 0 0 22px; font-weight: 700; }
  .card p { font-size: 27px; line-height: 1.45; margin: 0; max-width: 960px; color: #eee; }
  .card .foot { position: absolute; bottom: 40px; font-size: 19px; color: #bbb; }
  .card .bar { width: 90px; height: 5px; background: #f2c230; border-radius: 3px; margin: 0 0 26px; }
`;

type TourWindow = Window & {
  __tourState?: () => Promise<OverlayState>;
  __tourRender?: (s: OverlayState) => void;
  __tourHighlight?: (b: { x: number; y: number; width: number; height: number }) => void;
  __tourRipple?: () => void;
};

/**
 * Runs in the page (as an init script) on every load. It draws from window.__tourState(), which
 * the recorder exposes, and offers __tourRender / __tourHighlight / __tourRipple to tour.ts.
 */
function overlayInit(css: string) {
  if (window.top !== window) return;
  const w = window as TourWindow;
  type Els = { wrap: HTMLElement; cap: HTMLElement; cur: HTMLElement; hl: HTMLElement; card: HTMLElement };
  let root: ShadowRoot | null = null;
  let els: Els | null = null;
  let last: OverlayState | null = null;
  let hlTimer: ReturnType<typeof setTimeout> | undefined;
  function host(): Els {
    if (root && els && root.host.isConnected) return els;
    const h = document.createElement("div");
    h.setAttribute("data-tour-overlay", "");
    h.setAttribute("aria-hidden", "true");
    h.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    root = h.attachShadow({ mode: "open" });
    root.innerHTML =
      "<style>" +
      css +
      '</style><div class="wrap"><div class="card"></div><div class="hl"></div>' +
      '<div class="cur"></div><div class="cap"></div></div>';
    (document.body || document.documentElement).appendChild(h);
    const q = (s: string) => root!.querySelector(s) as HTMLElement;
    els = { wrap: q(".wrap"), cap: q(".cap"), cur: q(".cur"), hl: q(".hl"), card: q(".card") };
    return els;
  }
  const esc = (s: string) =>
    s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const animated = ["cap", "cur", "card"] as const;
  function render(s: OverlayState, instant: boolean) {
    if (!document.body) return;
    last = s;
    const e = host();
    if (instant) for (const k of animated) e[k].style.transition = "none";
    if (s.caption) {
      e.cap.textContent = s.caption;
      e.cap.classList.add("on");
    } else e.cap.classList.remove("on");
    if (s.cursor) {
      e.cur.style.left = `${s.cursor.x}px`;
      e.cur.style.top = `${s.cursor.y}px`;
      e.cur.classList.add("on");
    } else e.cur.classList.remove("on");
    if (s.card) {
      const kick = s.card.kind === "title" ? "How to" : "Done";
      e.card.innerHTML =
        `<div class="kick">${kick}</div><div class="bar"></div><h1>${esc(s.card.title)}</h1>` +
        `<p>${esc(s.card.body)}</p><div class="foot">${esc(s.card.foot)}</div>`;
      e.card.classList.add("on");
    } else e.card.classList.remove("on");
    if (instant) {
      void e.wrap.offsetHeight;
      requestAnimationFrame(() => {
        for (const k of animated) e[k].style.transition = "";
      });
    }
  }
  w.__tourRender = (s) => render(s, false);
  w.__tourHighlight = (b) => {
    const e = host();
    Object.assign(e.hl.style, {
      left: `${b.x - 6}px`,
      top: `${b.y - 6}px`,
      width: `${b.width + 12}px`,
      height: `${b.height + 12}px`,
    });
    e.hl.classList.add("on");
    clearTimeout(hlTimer);
    hlTimer = setTimeout(() => e.hl.classList.remove("on"), 1300);
  };
  w.__tourRipple = () => {
    const e = host();
    if (!last?.cursor) return;
    const r = document.createElement("div");
    r.className = "rip";
    r.style.left = `${last.cursor.x}px`;
    r.style.top = `${last.cursor.y}px`;
    e.wrap.appendChild(r);
    setTimeout(() => r.remove(), 600);
  };
  async function boot() {
    try {
      if (typeof w.__tourState !== "function") return;
      render(await w.__tourState(), true);
    } catch {
      // Not a tour page.
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else void boot();
  // React may replace parts of the body while it hydrates: put the overlay back if it goes.
  setInterval(() => {
    if (last && root && !root.host.isConnected) render(last, true);
  }, 300);
}
