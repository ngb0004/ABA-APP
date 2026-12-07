import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TUTORIALS } from "../../tutorials/manifest";
import { mixGraph, offsets, overlaps, type Placement } from "../../tutorials/mix";
import { clipId, collectTourLines, endSpeech, titleSpeech, wavDurationMs } from "../../tutorials/narration";
import { speechText } from "../../tutorials/speech";
import { holdMs, NARRATION_TAIL_MS, readingMs } from "../../tutorials/tour";

describe("narration pronunciation map", () => {
  it.each([
    ["Only BCBAs see it.", "Only B C B A's see it."],
    ["The BCBA approves.", "The B C B A approves."],
    ["A BCaBA or BCaBAs.", "A B C eh B A or B C eh B A's."],
    ["An RBT; two RBTs.", "An R B T; two R B T's."],
    ["It has VB-MAPP, ABLLS-R, AFLS and more.", "It has V B MAPP, Ables R, eh F L S and more."],
    ["HIPAA asks you to track it.", "Hippa asks you to track it."],
    ["Scan the TOTP code.", "Scan the authenticator code."],
    ["The CPT code shows in the PDF.", "The C P T code shows in the P D F."],
    ["Yoma gathers one ZIP file.", "Yoma gathers one zip file."],
    ["Has an IEP or IFSP", "Has an I E P or I F S P"],
    ["Click OK, and the goal is gone.", "Click okay, and the goal is gone."],
    ["Open Alpha Testchild.", "Open Alpha Test child."],
    ["Start a reauth plan.", "Start a re-auth plan."],
    ["Tick None / not applicable.", "Tick None or not applicable."],
    ["Goals & targets, e.g. manding.", "Goals and targets, for example manding."],
    ["It sees [Client] instead.", "It sees Client instead."],
    ["Due 2026-12-07 at 9:00 AM.", "Due December 7, 2026 at 9 AM."],
    ["Due 12/7/2026 at 9:05.", "Due December 7, 2026 at 9 oh 5."],
    ["Code 97153, 40 h/week, 15 min units.", "Code 9 7 1 5 3, 40 hours a week, 15 minutes units."],
    ["From {{goal.6.baseline_rate}} up.", "From a placeholder up."],
    ["Yoma keeps it in one place.", "Yoma keeps it in one place."],
  ])("%s", (written, spoken) => {
    expect(speechText(written)).toBe(spoken);
  });

  it("leaves words that only contain an abbreviation alone", () => {
    expect(speechText("IDENTITY and OKAY and RBT-A")).toBe("IDENTITY and OKAY and RBT-A");
  });

  it("speaks the cards", () => {
    expect(titleSpeech("Assessments", "Import a VB-MAPP.")).toBe("Assessments. Import a V B MAPP.");
    expect(endSpeech("You can sign in.")).toBe("That's it. You can sign in.");
  });
});

describe("narration timing", () => {
  it("holds a caption for its reading time or until the voice is done plus 0.4 s", () => {
    expect(NARRATION_TAIL_MS).toBe(400);
    expect(holdMs(readingMs("Short."))).toBe(2500);
    expect(holdMs(2500, 1000)).toBe(2500);
    expect(holdMs(2500, 4321.2)).toBe(4722);
  });

  it("caches clips by text and voice", () => {
    expect(clipId("Hello.")).toMatch(/^[0-9a-f]{64}$/);
    expect(clipId("Hello.")).toBe(clipId("Hello."));
    expect(clipId("Hello.")).not.toBe(clipId("Hello"));
  });

  const dir = mkdtempSync(join(tmpdir(), "narration-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("reads a WAV file's duration from its header", () => {
    const sr = 24000;
    const samples = sr * 1.5;
    const b = Buffer.alloc(44 + samples * 2);
    b.write("RIFF", 0, "ascii");
    b.writeUInt32LE(36 + samples * 2, 4);
    b.write("WAVEfmt ", 8, "ascii");
    b.writeUInt32LE(16, 16);
    b.writeUInt16LE(1, 20);
    b.writeUInt16LE(1, 22);
    b.writeUInt32LE(sr, 24);
    b.writeUInt32LE(sr * 2, 28);
    b.writeUInt16LE(2, 32);
    b.writeUInt16LE(16, 34);
    b.write("data", 36, "ascii");
    b.writeUInt32LE(samples * 2, 40);
    const f = join(dir, "a.wav");
    writeFileSync(f, b);
    expect(wavDurationMs(f)).toBe(1500);
    writeFileSync(join(dir, "b.wav"), "not audio");
    expect(() => wavDurationMs(join(dir, "b.wav"))).toThrow(/not a WAV/);
  });

  it("finds every spoken line of a tour in its source", () => {
    const gs = TUTORIALS.find((t) => t.key === "getting-started")!;
    const lines = collectTourLines(
      join(__dirname, "../../tutorials/tours/getting-started.ts"),
      gs.title,
      gs.summary,
    );
    expect(lines[0]).toBe(titleSpeech(gs.title, gs.summary));
    expect(lines).toContain("The audit log records who did what, and when. Only B C B A's see it.");
    expect(lines[lines.length - 1]).toBe(
      endSpeech("You can sign in, read your caseload, and find every part of the app."),
    );
    expect(lines.length).toBe(26);
  });
});

describe("narration mixing", () => {
  const p = (atMs: number, durationMs: number, text = "x"): Placement => ({
    file: `${text}.wav`,
    atMs,
    durationMs,
    text,
  });

  it("delays each clip to its caption and mixes without changing levels", () => {
    const g = mixGraph([p(0, 1000, "a"), p(2500.4, 1000, "b")], 10);
    expect(g).toContain("[0:a]aformat=sample_rates=24000:channel_layouts=mono,adelay=0:all=1[c0]");
    expect(g).toContain("adelay=2500:all=1[c1]");
    expect(g).toContain("amix=inputs=2:normalize=0");
    expect(g).toContain("apad=whole_dur=10.000,atrim=0:10.000[mix]");
  });

  it("reports clips that would talk over each other", () => {
    expect(overlaps([p(0, 1000, "a"), p(1400, 500, "b")])).toEqual([]);
    expect(overlaps([p(1400, 500, "b"), p(0, 1500, "a")])).toEqual(['"a" is still speaking when "b" starts']);
  });

  it("matches planned times to what was found", () => {
    expect(offsets([1000, 5000, 9000], [1012, 4950, 20000])).toEqual([12, -50, null]);
  });
});

describe("shipped how-to videos", () => {
  // Re-recorded with the narrator so far. When a section is re-recorded, remove it from this list.
  const NOT_YET_NARRATED = new Set([
    "clients",
    "intake",
    "assessments",
    "goals",
    "treatment-plan",
    "reauth-packet",
    "records",
    "payors",
    "team",
    "audit",
  ]);
  const videos = join(__dirname, "../../public/help/videos");
  const files = readdirSync(videos).filter((f) => f.endsWith(".mp4"));

  it.each(files)("%s has the narrator's voice (mono AAC) and H.264 video", (f) => {
    const key = f.replace(/\.mp4$/, "");
    const out = execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,codec_name,channels",
      "-of",
      "compact=nk=0:p=0",
      join(videos, f),
    ]).toString();
    expect(out).toContain("codec_name=h264|codec_type=video");
    if (NOT_YET_NARRATED.has(key)) {
      expect(out, `${key} now has audio: remove it from NOT_YET_NARRATED`).not.toContain("codec_type=audio");
      return;
    }
    expect(out).toContain("codec_name=aac|codec_type=audio|channels=1");
  });
});
