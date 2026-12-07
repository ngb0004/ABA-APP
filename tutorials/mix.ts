/**
 * Puts the narrator's voice into a recorded how-to video and checks that it lines up.
 *
 * Each caption's clip is placed where the caption appears in the trimmed video (the same timing
 * as the .vtt), the clips are mixed into one track, loudness-normalized to -16 LUFS (two passes),
 * encoded as mono AAC and muxed into the MP4 with faststart. checkSync then measures the result:
 * where each clip's speech actually starts in the final audio, and where each caption actually
 * appears in the picture, and fails if either is more than SYNC_TOLERANCE_MS off the plan.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { renameSync, rmSync } from "node:fs";

export type Placement = { file: string; atMs: number; durationMs: number; text: string };

export const SYNC_TOLERANCE_MS = 150;
export const TARGET_LUFS = -16;

function ffmpeg(args: string[]) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: "inherit" });
}

/** ffmpeg's stderr for an analysis run (filters that print what they find). */
function analyze(args: string[]): string {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", ...args, "-f", "null", "-"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`ffmpeg analysis failed: ${r.stderr?.slice(-2000)}`);
  return r.stderr ?? "";
}

export function durationSec(file: string): number {
  return Number(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      file,
    ])
      .toString()
      .trim(),
  );
}

/** Clips must not overlap: each caption is held until its clip has finished (tour.ts holdMs). */
export function overlaps(placements: Placement[]): string[] {
  const sorted = [...placements].sort((a, b) => a.atMs - b.atMs);
  const out: string[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (prev.atMs + prev.durationMs > cur.atMs + 1)
      out.push(`"${prev.text}" is still speaking when "${cur.text}" starts`);
  }
  return out;
}

/** The ffmpeg filter graph that delays every clip to its place and mixes them, padded to `totalSec`. */
export function mixGraph(placements: Placement[], totalSec: number): string {
  const delays = placements.map((p, i) => {
    const ms = Math.max(0, Math.round(p.atMs));
    return `[${i}:a]aformat=sample_rates=24000:channel_layouts=mono,adelay=${ms}:all=1[c${i}]`;
  });
  const inputs = placements.map((_, i) => `[c${i}]`).join("");
  const total = totalSec.toFixed(3);
  return (
    `${delays.join(";")};${inputs}amix=inputs=${placements.length}:normalize=0:duration=longest:dropout_transition=0,` +
    `apad=whole_dur=${total},atrim=0:${total}[mix]`
  );
}

/** Adds the narration to `videoOnly` (an MP4 without audio) and writes `out`. */
export function addNarration(videoOnly: string, placements: Placement[], out: string, workDir: string) {
  if (!placements.length) throw new Error("No narration to add");
  const bad = overlaps(placements);
  if (bad.length) throw new Error(`Narration overlaps:\n  ${bad.join("\n  ")}`);
  const total = durationSec(videoOnly);
  const last = placements.reduce((m, p) => Math.max(m, p.atMs + p.durationMs), 0);
  if (last > total * 1000 + 50)
    throw new Error(`Narration runs ${Math.round(last - total * 1000)} ms past the end of the video`);
  const mix = `${workDir}/mix.wav`;
  ffmpeg([
    ...placements.flatMap((p) => ["-i", p.file]),
    "-filter_complex",
    mixGraph(placements, total),
    "-map",
    "[mix]",
    "-c:a",
    "pcm_s16le",
    mix,
  ]);
  // Two-pass loudness normalization: measure, then apply linearly (no pumping between lines).
  const target = `I=${TARGET_LUFS}:TP=-1.5:LRA=11`;
  const report = analyze(["-i", mix, "-af", `loudnorm=${target}:print_format=json`]);
  const json = report.slice(report.lastIndexOf("{"), report.lastIndexOf("}") + 1);
  const m = JSON.parse(json) as Record<string, string>;
  const measured =
    `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:` +
    `measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const tmp = `${out}.tmp.mp4`;
  ffmpeg([
    "-i",
    videoOnly,
    "-i",
    mix,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-af",
    `loudnorm=${target}:${measured}`,
    "-ar",
    "48000",
    "-ac",
    "1",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-t",
    total.toFixed(3),
    "-movflags",
    "+faststart",
    tmp,
  ]);
  renameSync(tmp, out);
  rmSync(mix, { force: true });
}

/** Integrated loudness (LUFS) of a file's audio. */
export function loudness(file: string): number {
  const r = analyze(["-i", file, "-map", "0:a", "-af", "ebur128=framelog=quiet"]);
  const m = [...r.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop();
  if (!m) throw new Error("Could not measure loudness");
  return Number(m[1]);
}

/** Times (ms) where speech starts in a file's audio: the ends of silences, plus 0 if it starts loud. */
export function speechOnsets(file: string): number[] {
  const r = analyze(["-i", file, "-map", "0:a", "-af", "silencedetect=n=-42dB:d=0.25"]);
  const starts = [...r.matchAll(/silence_start: (-?[\d.]+)/g)].map((x) => Number(x[1]) * 1000);
  const ends = [...r.matchAll(/silence_end: ([\d.]+)/g)].map((x) => Number(x[1]) * 1000);
  const onsets = ends.slice();
  if (!starts.length || starts[0]! > 50) onsets.unshift(0);
  return onsets;
}

/**
 * Times (ms) where the caption bar changes in the picture: scene changes in a crop of the bottom of
 * the frame, where captions sit (tour.ts .cap: 26 px from the bottom, up to 1100 px wide).
 */
export function captionChanges(file: string, size = { width: 1280, height: 720 }): number[] {
  const w = 1100;
  const h = 110;
  const crop = `crop=${w}:${h}:${(size.width - w) / 2}:${size.height - h - 16}`;
  const r = analyze(["-i", file, "-an", "-vf", `${crop},select='gt(scene\\,0.015)',showinfo`]);
  return [...r.matchAll(/pts_time:([\d.]+)/g)].map((x) => Number(x[1]) * 1000);
}

/** For each planned time, the offset (found - planned) of the nearest found time, or null if none is near. */
export function offsets(planned: number[], found: number[], windowMs = 600): (number | null)[] {
  return planned.map((p) => {
    let best: number | null = null;
    for (const f of found)
      if (Math.abs(f - p) <= windowMs && (best === null || Math.abs(f - p) < Math.abs(best))) best = f - p;
    return best;
  });
}

export type SyncReport = { audio: (number | null)[]; video: (number | null)[]; problems: string[] };

/**
 * Checks the finished video: every clip's speech must start within SYNC_TOLERANCE_MS of its planned
 * place, and so must the caption it belongs to (where a caption change can be seen; cards are
 * checked by the recorder's black-frame timing instead).
 */
export function checkSync(
  file: string,
  placements: Placement[],
  captionStarts: (number | null)[],
): SyncReport {
  const planned = placements.map((p) => p.atMs);
  const audio = offsets(planned, speechOnsets(file));
  const changes = captionChanges(file);
  const video = captionStarts.map((c) => (c === null ? null : (offsets([c], changes)[0] ?? null)));
  const problems: string[] = [];
  placements.forEach((p, i) => {
    const a = audio[i];
    if (a === null || a === undefined) problems.push(`no speech found near ${fmt(p.atMs)} for "${p.text}"`);
    else if (Math.abs(a) > SYNC_TOLERANCE_MS)
      problems.push(`speech for "${p.text}" starts ${Math.round(a)} ms off (at ${fmt(p.atMs)})`);
  });
  const seen = video.filter((v): v is number => v !== null);
  const checked = captionStarts.filter((c) => c !== null).length;
  video.forEach((v, i) => {
    if (v !== null && Math.abs(v) > SYNC_TOLERANCE_MS)
      problems.push(
        `caption "${placements[i]!.text}" appears ${Math.round(v)} ms off its voice (at ${fmt(planned[i]!)})`,
      );
  });
  if (checked && seen.length < checked * 0.6)
    problems.push(`only ${seen.length} of ${checked} caption changes were found in the picture`);
  return { audio, video, problems };
}

const fmt = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
