# How-to videos

Short screen recordings of the real app on synthetic data, one per section, shown on the in-app
**Help** page (`/help`). Playwright drives the app; large on-screen captions explain each step and
are also saved as a WebVTT captions track. There is no voice.

```
tutorials/
  manifest.ts        every section: key, title, summary, group, related routes (also used by /help
                     and the "Watch how" link in the top bar)
  tour.ts            the tour API (captions, pointer, highlight, title and end cards, VTT)
  auth.ts            synthetic sign-ins (USERS) and authenticator codes; never prints secrets
  tours/<key>.ts     one tour per section; tours/index.ts lists them all
  tours/getting-started.ts   the reference example
  record.ts          records tours to public/help/videos/<key>.mp4 + .jpg + .vtt
  prepare.sh         one-time: template database aba_tour_tpl + production build in .next-tour
  serve.sh           an isolated server: fresh database cloned from the template, then next start
  stop.sh            stops a server started by serve.sh and drops its database
```

Rules: synthetic clients only; never show or log the demo password or a TOTP secret (password
fields are masked on screen, which is fine); no assessment item wording beyond what the app already
shows; never change how the app behaves to suit a video. If a tour finds a bug, report it.

## One-time set-up

```bash
pnpm videos:prepare            # ~1-2 min: seeds aba_tour_tpl (as of today) and builds .next-tour
```

Run it again after app code changes (the build is reused by every server) or on a new day if you
want the dataset's "today" to move. `bash tutorials/prepare.sh --no-build` reseeds only.

## Run your own isolated server

Each section gets its own port and database so tours that change data never collide and nothing
needs rebuilding. Use port **3300 + N** (N = the section's position in `manifest.ts`, 1-11) and
database **`aba_tour_<key>`** with dashes turned into underscores:

| N   | key             | port | database                 |
| --- | --------------- | ---- | ------------------------ |
| 1   | getting-started | 3301 | aba_tour_getting_started |
| 2   | clients         | 3302 | aba_tour_clients         |
| 3   | intake          | 3303 | aba_tour_intake          |
| 4   | assessments     | 3304 | aba_tour_assessments     |
| 5   | goals           | 3305 | aba_tour_goals           |
| 6   | treatment-plan  | 3306 | aba_tour_treatment_plan  |
| 7   | reauth-packet   | 3307 | aba_tour_reauth_packet   |
| 8   | records         | 3308 | aba_tour_records         |
| 9   | payors          | 3309 | aba_tour_payors          |
| 10  | team            | 3310 | aba_tour_team            |
| 11  | audit           | 3311 | aba_tour_audit           |

```bash
# start (in the background); the PID is saved in tutorials/.run/3303.pid
bash tutorials/serve.sh 3303 aba_tour_intake > tutorials/.run/3303.log 2>&1 &
# wait until it answers
until curl -sf -o /dev/null http://localhost:3303/login; do sleep 1; done
# ... record, look at frames, edit, record again ...
# a clean slate for the next take: stop (drops the database) and start again
bash tutorials/stop.sh 3303
```

`serve.sh` always starts from the clean seeded template (a fresh clone takes about a second), so
restart the server before each take of a tour that changes data. Never use `pkill -f`; stop.sh kills
the saved PID. Servers use the mock LLM, `DEPLOYMENT=local` (so "Copy invite link" shows the link
and the bundled sample files can be imported) and `APP_AS_OF` pinned to the template's seed date.

## Record

```bash
pnpm videos:record intake --base-url http://localhost:3303   # against your own server
pnpm videos:record intake                                    # starts/stops a fresh server itself (port 3390)
pnpm videos:record                                           # every finished tour, one fresh server each
```

Only one recording at a time may use the automatic server (it always uses port 3390); with
`--base-url` you can record in parallel with other sections. Output:
`public/help/videos/<key>.mp4` (H.264, CRF 28, no audio, faststart), `<key>.jpg` (poster: the title
card) and `<key>.vtt`. The recorder trims the lead-in and lines captions up with the picture by
finding the title and end cards in the recording (it prints `Timing: ...`; the scale should be
about 1.0000). The Help page shows a player once the .mp4 and .vtt exist (restart a running
server to serve new files).

## Check your video (do this every time)

```bash
F=/tmp/frames-intake; rm -rf $F; mkdir -p $F
ffmpeg -loglevel error -i public/help/videos/intake.mp4 -vf fps=1/10 $F/f%02d.png
# a precise moment, e.g. 42.5 s:
ffmpeg -loglevel error -ss 42.5 -i public/help/videos/intake.mp4 -frames:v 1 $F/at42.png
grep -A1 -e "-->" public/help/videos/intake.vtt | grep -v '^--$' | paste - -   # cue list
```

Open the frames (Read tool) and check: captions readable and matching what is on screen, pointer
visible on the thing being explained, no error pages or spinners, nothing cut off, no secrets
(password shows as dots, no TOTP secret, nothing that looks like real PHI). Note `fps=1/10` frames
are not exactly at 0/10/20 s; use `-ss` when checking a caption boundary.

## Writing a tour

Each `tours/<key>.ts` already exists as a placeholder (`pending: true`). Replace it:

```ts
import { USERS } from "../auth";
import { defineTour } from "../tour";

export default defineTour({
  key: "intake", // must match manifest.ts (title and summary come from there)
  as: USERS.bcba, // signed in off camera before recording; null = start signed out
  start: "/clients", // first page, shown under the title card
  async run(t) {
    const page = t.page;
    await t.begin(); // title card (at least 5 s, longer for a long summary), then the start page
    await t.caption("Open the client whose intake you want to record.", { wait: false });
    await t.click(page.getByRole("link", { name: "Alpha Testchild" }));
    await t.click(page.getByRole("link", { name: "Intake" }));
    await t.caption("Intake holds what the family tells you at the first visit.");
    await t.typeSlow(page.locator("#some-field"), "Calm text a parent might say");
    await t.finish("You can record a parent intake and see which answers stay private.");
  },
});
```

API (`t` is a `Tour`):

- `t.begin()` / `t.finish(recap)`: title card and end card, each held for its reading time (at
  least 5 s). Always call both.
- `t.caption(text, { wait?, extraMs? })`: shows a caption and waits its reading time
  (60 ms per character, minimum 2.5 s). It stays up until the next caption. With
  `{ wait: false }` the tour moves on at once, but the caption still stays up for its full reading
  time before the next one replaces it. Max 150 characters (two lines); no 6+ digit numbers.
- `t.point(locator, { holdMs? })`: moves the pointer to an element and outlines it.
- `t.click(locator)`: point, outline, click ripple, click, wait for the network to settle.
- `t.typeSlow(locator, text, { delayMs? })`: clicks into a field and types at human speed.
- `t.scrollBy(dy)`, `t.pause(ms)`, `t.goto(path)`, `t.clearCaption()`.
- `authenticatorCode(email)` and `demoPassword()` from `auth.ts` for a visible sign-in (see
  getting-started). `USERS` has the synthetic sign-ins by role.

Tips: use role/label locators (`getByRole`, `getByLabel`), as the e2e tests do (`e2e/*.spec.ts` are
good recipes for each section). Point at a thing _while_ its caption is up. Keep a video to about
1.5-3 minutes. The video is trimmed to start at the title card, so set-up you do _before_
`t.begin()` is never seen: create data a lesson needs but does not teach (for example a plan to
open) with `page.request` calls or by driving the page before `t.begin()`.

## Caption style guide

Viewers are BCBAs, BCaBAs, RBTs and authorization coordinators, not technical people.

- **Plain, everyday words, second person.** "Click Approve when the section reads the way you want."
- **Short.** One idea per caption, one or two lines. Split long thoughts into two captions.
- **Say why, not only what.** "Approve each section yourself. The AI only drafts; you sign off."
- **Name things exactly as the screen does** (button and tab labels, in the same case).
- **No jargon without a plain explanation.** Not "token", "RLS", "tenant", "endpoint". If the
  screen shows something like `{{goal.1.baseline_pct}}`, explain it: "Numbers appear as
  placeholders that Yoma fills in from your data, so the AI can never invent a figure."
- **Calm and reassuring**, no exclamation marks, no hype, no "simply" or "just".
- **Clinically careful.** Don't give clinical advice; describe what the app does. Never quote
  assessment item wording.
- **Fictional data.** Use the synthetic clients; never type anything that looks like a real person.

## What the seed data offers (Sample Practice)

Sign-ins (`USERS` in auth.ts): BCBA `bcba@sample-practice.test` (Avery Sample, sees everything,
Audit log and Settings), BCaBA `bcaba@sample-practice.test` (Jordan Sample: Bravo and Charlie),
RBT `rbt@sample-practice.test` (Riley Sample: Alpha and Charlie), auth coordinator
`coordinator@sample-practice.test` (Casey Sample).

Clients (all synthetic):

- **Alpha Testchild**: age 3, Amerigroup GA Medicaid, _initial_ authorization (assessment units
  only), VB-MAPP level 1 (one administration) and an ABLLS-R, 7 goals with data, intake filled in
  (peanut allergy). No plan yet: the natural client for an _initial_ treatment plan.
- **Bravo Testchild**: age 6, Cigna/Evernorth, 40 h/week, authorization ends in about 3 weeks, two
  VB-MAPP administrations, a _draft_ AFLS waiting to be confirmed, 9 goals, months of sessions
  (two short-staffed weeks). The natural client for a _reauthorization_.
- **Charlie Testchild**: age 9, TRICARE East (primary) + Aetna (secondary, documents unsigned),
  reauth with outcome measures due, bolting safety flag, sessions including a telehealth month.
- **Golf Testchild**: inactive (transferred); BCBA and coordinator only (Clients > Inactive).

No plans or packets exist in the seed: tours for the plan and packet create one on camera (or via
`page.request` before `t.begin()`). The mock LLM drafts sections deterministically.
