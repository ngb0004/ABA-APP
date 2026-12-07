/**
 * Records how-to videos from tours (tutorials/tours/<key>.ts).
 *
 *   pnpm videos:record                          every finished tour, each on its own fresh server
 *   pnpm videos:record clients intake           just these tours, each on its own fresh server
 *   pnpm videos:record clients --base-url http://localhost:3301
 *                                               record against a server you started yourself
 *                                               (bash tutorials/serve.sh 3301 aba_tour_clients)
 *
 * Output per tour, in public/help/videos/: <key>.mp4 (H.264 with the narrator's voice as mono AAC),
 * <key>.jpg (poster) and <key>.vtt (captions, timed to the trimmed video). Raw recordings go to
 * tutorials/.run/raw/. Needs `pnpm videos:prepare` once (narrator, template database and the
 * .next-tour build). Every line of a tour is spoken before its recording starts (tutorials/narration.ts),
 * and the finished video's audio/caption timing is checked; a video that is out of sync fails.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, openSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { signInQuietly } from "./auth";
import { addNarration, checkSync, durationSec, loudness, SYNC_TOLERANCE_MS, type Placement } from "./mix";
import { collectTourLines, Narrator } from "./narration";
import { Tour, toVtt, type TourDef } from "./tour";
import { TOURS } from "./tours";

const ROOT = path.resolve(__dirname, "..");
const OUT = path.join(ROOT, "public/help/videos");
const RAW = path.join(ROOT, "tutorials/.run/raw");
const VIEWPORT = { width: 1280, height: 720 };
const AUTO_PORT = 3390;

function parseArgs(argv: string[]) {
  const keys: string[] = [];
  let baseURL: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--base-url") baseURL = argv[++i] ?? null;
    else if (a.startsWith("--base-url=")) baseURL = a.slice("--base-url=".length);
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}`);
    else keys.push(a);
  }
  return { keys, baseURL };
}

async function waitForServer(baseURL: string, child?: ChildProcess) {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    if (child && child.exitCode !== null) throw new Error("The tour server exited; see its log");
    try {
      const r = await fetch(`${baseURL}/login`);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`No server at ${baseURL}`);
}

function startServer(port: number, db: string): ChildProcess {
  mkdirSync(path.join(ROOT, "tutorials/.run"), { recursive: true });
  const log = openSync(path.join(ROOT, `tutorials/.run/${port}.log`), "w");
  return spawn("bash", ["tutorials/serve.sh", String(port), db], { cwd: ROOT, stdio: ["ignore", log, log] });
}

function stopServer(port: number) {
  execFileSync("bash", ["tutorials/stop.sh", String(port)], { cwd: ROOT, stdio: "inherit" });
}

/** Start times (seconds) of the near-black stretches in a video: the title and end cards. */
function blackStarts(file: string): number[] {
  const r = spawnSync(
    "ffmpeg",
    ["-hide_banner", "-i", file, "-vf", "blackdetect=d=1:pix_th=0.12:pic_th=0.88", "-an", "-f", "null", "-"],
    { encoding: "utf8" },
  );
  return [...(r.stderr ?? "").matchAll(/black_start:([\d.]+)/g)].map((m) => Number(m[1]));
}

function ffmpeg(args: string[]) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
}

async function recordTour(browser: Browser, def: TourDef, baseURL: string, narrator: Narrator) {
  const rawDir = path.join(RAW, def.key);
  rmSync(rawDir, { recursive: true, force: true });
  mkdirSync(rawDir, { recursive: true });
  const storageState = def.as ? await signInQuietly(browser, baseURL, def.as) : undefined;
  const context = await browser.newContext({
    baseURL,
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    storageState,
    recordVideo: { dir: rawDir, size: VIEWPORT },
  });
  let tour: Tour | null = null;
  await Tour.install(context, () => tour!.overlayState());
  const page = await context.newPage();
  tour = new Tour(page, def);
  tour.narrator = narrator;
  tour.t0 = Date.now();
  try {
    await def.run(tour);
  } finally {
    tour.end();
    await context.close();
  }
  const raw = readdirSync(rawDir).find((f) => f.endsWith(".webm"));
  if (!raw) throw new Error("Playwright saved no video");
  mkdirSync(OUT, { recursive: true });
  const mp4 = path.join(OUT, `${def.key}.mp4`);
  const rawFile = path.join(rawDir, raw);
  // Line the captions up with the picture. The recording starts a moment after the page does, so
  // find the title and end cards in the video (the only full-screen dark frames) and map the
  // tour's clock onto the video's between them. Without both cards, fall back to the tour's clock.
  const black = blackStarts(rawFile);
  const titleWall = tour.titleShownMs ?? tour.leadMs;
  let trimMs = tour.leadMs;
  let toVideoMs = (ms: number) => ms - trimMs;
  if (black.length >= 1 && black[0]! * 1000 < titleWall + 5000) {
    trimMs = Math.round(black[0]! * 1000);
    const endWall = tour.endShownMs;
    const endVideo = black.length >= 2 ? black[black.length - 1]! * 1000 : null;
    const scale =
      endWall !== null && endVideo !== null && endWall > titleWall
        ? (endVideo - trimMs) / (endWall - titleWall)
        : 1;
    toVideoMs = (ms: number) => (ms - titleWall) * scale;
    console.log(
      `Timing: the video started ${Math.round(titleWall - trimMs)} ms after the page; scale ${scale.toFixed(4)}`,
    );
  } else console.log("Timing: title card not found in the video; using the tour clock");
  const lead = (trimMs / 1000).toFixed(3);
  const silent = path.join(rawDir, "video-only.mp4");
  ffmpeg([
    "-i",
    rawFile,
    "-ss",
    lead,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "28",
    "-pix_fmt",
    "yuv420p",
    "-r",
    "25",
    "-movflags",
    "+faststart",
    silent,
  ]);
  // The narrator: each caption's clip starts where the caption appears (the .vtt timing).
  const spoken = tour.cues.filter((c) => c.clip);
  const placements: Placement[] = spoken.map((c) => ({
    file: c.clip!.file,
    atMs: Math.max(0, toVideoMs(c.startMs)),
    durationMs: c.clip!.durationMs,
    text: c.text,
  }));
  // Built and checked next to the raw recording; it replaces the shipped video only if it is in sync.
  const narrated = path.join(rawDir, "narrated.mp4");
  addNarration(silent, placements, narrated, rawDir);
  // Cards are found by black-frame timing above; captions are checked in the picture.
  const cards = new Set([spoken[0], spoken[spoken.length - 1]]);
  const sync = checkSync(
    narrated,
    placements,
    spoken.map((c, i) => (cards.has(c) ? null : placements[i]!.atMs)),
  );
  const abs = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).map(Math.abs);
  const worst = (xs: (number | null)[]) => Math.round(Math.max(0, ...abs(xs)));
  console.log(
    `Narration: ${placements.length} clips, ${loudness(narrated).toFixed(1)} LUFS; voice starts within ` +
      `${worst(sync.audio)} ms of plan, captions within ${worst(sync.video)} ms of their voice ` +
      `(${abs(sync.video).length} caption changes seen)`,
  );
  if (sync.problems.length)
    throw new Error(
      `${def.key}: narration is out of sync (tolerance ${SYNC_TOLERANCE_MS} ms):\n  ${sync.problems.join("\n  ")}`,
    );
  copyFileSync(narrated, mp4);
  ffmpeg(["-ss", "2", "-i", mp4, "-frames:v", "1", "-q:v", "3", path.join(OUT, `${def.key}.jpg`)]);
  writeFileSync(path.join(OUT, `${def.key}.vtt`), toVtt(tour.cues, trimMs, toVideoMs));
  console.log(
    `Recorded ${def.key}: ${mp4} (${Math.round(durationSec(mp4))} s, ${tour.cues.length} captions)`,
  );
}

async function main() {
  const { keys, baseURL } = parseArgs(process.argv.slice(2));
  for (const k of keys)
    if (!TOURS.some((t) => t.key === k))
      throw new Error(`No tour "${k}". Tours: ${TOURS.map((t) => t.key).join(", ")}`);
  const chosen = keys.length ? TOURS.filter((t) => keys.includes(t.key)) : TOURS.filter((t) => !t.pending);
  const pending = chosen.filter((t) => t.pending);
  if (pending.length) throw new Error(`Not written yet: ${pending.map((t) => t.key).join(", ")}`);
  if (baseURL && chosen.length > 1)
    console.log("Note: these tours share one server and database; mutating tours may affect each other.");
  // Speak every line before any recording starts, so the narrator never holds up a take.
  const narrator = new Narrator();
  for (const def of chosen)
    narrator.synthesize(
      collectTourLines(path.join(ROOT, `tutorials/tours/${def.key}.ts`), def.title, def.summary),
    );
  const browser = await chromium.launch();
  try {
    for (const def of chosen) {
      if (baseURL) {
        await waitForServer(baseURL);
        await recordTour(browser, def, baseURL, narrator);
        continue;
      }
      // A fresh server and database for each tour, so tours that change data never collide.
      const db = `aba_tour_rec_${def.key.replace(/-/g, "_")}`;
      const child = startServer(AUTO_PORT, db);
      try {
        await waitForServer(`http://localhost:${AUTO_PORT}`, child);
        await recordTour(browser, def, `http://localhost:${AUTO_PORT}`, narrator);
      } finally {
        stopServer(AUTO_PORT);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
