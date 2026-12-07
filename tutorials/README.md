# How-to videos

Short screen recordings of the real app on synthetic data, one per section, shown on the in-app
**Help** page (`/help`). Playwright drives the app; large on-screen captions explain each step and
are also saved as a WebVTT captions track. A narrator (a calm female voice, made on this machine with
the open Kokoro text-to-speech model) speaks every caption, and the title and end cards.

```
tutorials/
  manifest.ts        every section: key, title, summary, group, related routes (also used by /help
                     and the "Watch how" link in the top bar)
  tour.ts            the tour API (captions, pointer, highlight, title and end cards, VTT)
  speech.ts          the pronunciation map: how the narrator says a caption (BCBA -> "B C B A")
  narration.ts       the narrator: speaks and caches each line (.cache/tts/clips), finds a tour's lines
  mix.ts             puts the voice into the MP4 (-16 LUFS, mono AAC) and checks the A/V sync
  tts/setup.sh       one-time: the narrator's Python environment and model files in .cache/tts
  tts/narrate.py     speaks a list of lines into 24 kHz mono WAV files
  tts/requirements.txt   pinned Python packages for the narrator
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
pnpm videos:prepare            # ~1-2 min: narrator set-up, seeds aba_tour_tpl (as of today), builds .next-tour
pnpm videos:tts-setup          # only the narrator set-up (prepare runs it too)
```

The narrator set-up (`tutorials/tts/setup.sh`) is idempotent and takes a few seconds once done. The
first time it creates a Python virtual environment in `.cache/tts/venv` with the exact package
versions in `tutorials/tts/requirements.txt` (needs Python 3.11-3.13 and internet access to PyPI)
and downloads the two model files (about 350 MB) from a fixed Hugging Face commit into
`.cache/tts/models`, checking each file's SHA-256. `.cache/` is not committed.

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
`public/help/videos/<key>.mp4` (H.264, CRF 28, narration as mono AAC 96 kbps at about -16 LUFS,
faststart), `<key>.jpg` (poster: the title card) and `<key>.vtt`. The recorder trims the lead-in and
lines captions up with the picture by finding the title and end cards in the recording (it prints
`Timing: ...`; the scale should be about 1.0000). The Help page shows a player once the .mp4 and .vtt
exist (restart a running server to serve new files).

How the narration works:

1. Before recording, the recorder finds every caption and card in the tour's source and speaks the
   new ones (`Narrator: speaking N new line(s)`). Clips are cached in `.cache/tts/clips` by a hash
   of the spoken text and voice, so a second take only speaks lines you changed. A caption built at
   run time (not a plain string) is spoken when it comes up, with a warning; the video then waits a
   second or two for it, which is harmless but slower.
2. Each caption stays on screen for its reading time or until the narrator has finished plus 0.4 s,
   whichever is longer, so the voice is never cut off. With `{ wait: false }` the tour keeps acting
   while the narrator talks (as when typing), and the next caption still waits for the voice.
3. After recording, each clip is placed exactly where its caption appears in the trimmed video (the
   .vtt times), mixed, normalized and muxed in.
4. The recorder then checks the finished file: where each clip's speech starts (ffmpeg
   silencedetect) and where each caption appears in the picture (changes in the caption strip) must
   be within 150 ms of the plan. It prints
   `Narration: N clips, -16.0 LUFS; voice starts within X ms of plan, captions within Y ms ...` and
   fails loudly (no new poster or .vtt is written) if anything is off. Record again if that happens.

After re-recording a section, remove its key from `NOT_YET_NARRATED` in
`tests/unit/narration.test.ts` (the test checks every .mp4 has a mono AAC voice track).

## Check your video (do this every time)

```bash
F=/tmp/frames-intake; rm -rf $F; mkdir -p $F
ffmpeg -loglevel error -i public/help/videos/intake.mp4 -vf fps=1/10 $F/f%02d.png
# a precise moment, e.g. 42.5 s:
ffmpeg -loglevel error -ss 42.5 -i public/help/videos/intake.mp4 -frames:v 1 $F/at42.png
grep -A1 -e "-->" public/help/videos/intake.vtt | grep -v '^--$' | paste - -   # cue list
```

Check the voice too:

```bash
ffprobe -v error -show_entries stream=codec_type,codec_name,channels -of compact public/help/videos/intake.mp4
ffmpeg -i public/help/videos/intake.mp4 -map 0:a -af silencedetect=n=-42dB:d=0.25 -f null - 2>&1 \
  | grep silence_end    # speech starts: compare with the cue list above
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

- `t.begin()` / `t.finish(recap, { say? })`: title card and end card, each held for its reading
  time (at least 5 s) and until the narrator is done. The narrator reads the title and summary, and
  "That's it." plus the recap. Always call both.
- `t.caption(text, { wait?, extraMs?, say? })`: shows a caption, speaks it, and waits its reading
  time (60 ms per character, minimum 2.5 s) or the narrator's time plus 0.4 s, whichever is longer.
  It stays up until the next caption. With `{ wait: false }` the tour moves on at once, but the
  caption still stays up (and the narrator keeps talking) for its full time before the next one
  replaces it. `say` is what the narrator speaks instead, when the written caption reads badly
  aloud (for example a caption that quotes a `{{placeholder}}`); the pronunciation map below still
  applies to it. Max 150 characters (two lines); no 6+ digit numbers.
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

## How the narrator says things

Captions keep their written form; only the voice changes. `tutorials/speech.ts` applies these
(checked against the phonemes the voice produces and a speech-recognition pass):

| Written                      | Spoken                                                     |
| ---------------------------- | ---------------------------------------------------------- |
| BCBA / BCBAs                 | "B C B A" / "B C B A's"                                    |
| BCaBA / BCaBAs               | "B C eh B A" / "B C eh B A's" (a lone "A" is read "uh")    |
| RBT / RBTs                   | "R B T" / "R B T's"                                        |
| VB-MAPP, ABLLS-R, AFLS       | "V B MAPP", "Ables R", "eh F L S"                          |
| HIPAA, TOTP                  | "Hippa", "authenticator"                                   |
| CPT, PDF, ZIP, IEP, IFSP, ID | spelled out ("C P T"...), "zip"                            |
| OK, Testchild, reauth        | "okay", "Test child", "re-auth"                            |
| e.g., i.e., &, word / word   | "for example", "that is", "and", "word or word"            |
| 2026-12-07, 12/7/2026, 9:00  | "December 7, 2026", "9" (9:30 -> "9 30", 9:05 -> "9 oh 5") |
| 97153 (five digits)          | "9 7 1 5 3"                                                |
| `{{...}}`, [Client]          | "a placeholder", "Client"                                  |

"Yoma" is said correctly as written. If a word comes out wrong, add it to `WORDS` in speech.ts (with
a test in `tests/unit/narration.test.ts`) or give that one caption a `say` text. Write captions that
read well aloud: full sentences, no lists of symbols.

## The narrator's model and licenses

- Voice model: **Kokoro-82M** by hexgrad, **Apache-2.0** (weights and voices), voice `af_heart`,
  American English, speed 1.0. We use the ONNX export published as `fastrtc/kokoro-onnx` on Hugging
  Face (files `kokoro-v1.0.onnx` and `voices-v1.0.bin`, commit
  `8d07950c9b6c87ce6809e9bba7bd494336217c2a`; that repository's card is MIT).
- Python packages (only on the machine that records; nothing is shipped in the app): `kokoro-onnx`
  (MIT), `onnxruntime` (MIT), `soundfile` (BSD-3-Clause), `numpy` (BSD-3-Clause), and for turning
  text into sounds `phonemizer` and the bundled `espeak-ng` (`espeakng-loader`), both GPL-3.0.
- The narration is made locally from our own caption text; no text is sent to a speech service.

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
