/**
 * The narrator's voice for the how-to videos: Kokoro-82M (Apache-2.0), voice "af_heart", American
 * English, normal speed. Every caption (and the title and end cards) is spoken; tutorials/speech.ts
 * turns the written caption into the words to say.
 *
 * Clips are made with tutorials/tts/narrate.py in the Python environment that tutorials/tts/setup.sh
 * builds (.cache/tts), and cached by a SHA-256 of the spoken text and the voice settings in
 * .cache/tts/clips, so re-recording a tour only speaks lines that changed. The recorder speaks all of
 * a tour's lines before it starts recording (collectTourLines finds them in the tour's source).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { speechText } from "./speech";

export const VOICE = { model: "kokoro-v1.0", voice: "af_heart", lang: "en-us", speed: 1.0 } as const;

const ROOT = path.resolve(__dirname, "..");
const TTS_DIR = process.env.TTS_DIR ?? path.join(ROOT, ".cache/tts");
const PYTHON = path.join(TTS_DIR, "venv/bin/python");
const MODELS = path.join(TTS_DIR, "models");
export const CLIP_DIR = path.join(TTS_DIR, "clips");
const NARRATE = path.join(ROOT, "tutorials/tts/narrate.py");

export type Clip = { file: string; durationMs: number; spoken: string };

/** Cache key of a spoken line: its text and every voice setting. */
export function clipId(spoken: string): string {
  return createHash("sha256")
    .update(JSON.stringify({ text: spoken, ...VOICE }))
    .digest("hex");
}

/** Duration of a PCM WAV file, from its header. */
export function wavDurationMs(file: string): number {
  const b = readFileSync(file);
  if (b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE")
    throw new Error(`${file} is not a WAV file`);
  let byteRate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString("ascii", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === "fmt ") byteRate = b.readUInt32LE(at + 16);
    if (id === "data") {
      if (!byteRate) break;
      return (Math.min(size, b.length - at - 8) / byteRate) * 1000;
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`${file} has no audio data`);
}

/** Title card narration: the title, then the summary. */
export const titleSpeech = (title: string, summary: string) => speechText(`${title}. ${summary}`);
/** End card narration: "That's it." and the recap. */
export const endSpeech = (recap: string) => speechText(`That's it. ${recap}`);

export class Narrator {
  constructor() {
    if (!existsSync(PYTHON) || !existsSync(path.join(MODELS, "voices-v1.0.bin")))
      throw new Error("The narrator is not set up. Run: pnpm videos:tts-setup");
    mkdirSync(CLIP_DIR, { recursive: true });
  }

  private file(spoken: string) {
    return path.join(CLIP_DIR, `${clipId(spoken)}.wav`);
  }

  /** Speaks every line that is not cached yet (one Python run for all of them). */
  synthesize(spokenLines: string[]) {
    const missing = [...new Set(spokenLines)].filter((s) => !existsSync(this.file(s)));
    if (!missing.length) return;
    console.log(`Narrator: speaking ${missing.length} new line(s)`);
    const tmp = path.join(CLIP_DIR, `.batch-${process.pid}`);
    mkdirSync(tmp, { recursive: true });
    const list = path.join(tmp, "lines.json");
    const report = path.join(tmp, "report.json");
    writeFileSync(list, JSON.stringify(missing.map((text) => ({ id: clipId(text), text }))));
    const r = spawnSync(
      PYTHON,
      [
        "-I",
        NARRATE,
        "--models",
        MODELS,
        "--in",
        list,
        "--out-dir",
        CLIP_DIR,
        "--report",
        report,
        "--voice",
        VOICE.voice,
        "--lang",
        VOICE.lang,
        "--speed",
        String(VOICE.speed),
      ],
      { stdio: ["ignore", "inherit", "inherit"] },
    );
    if (r.status !== 0) throw new Error("The narrator failed (tutorials/tts/narrate.py)");
  }

  /** The clip for a spoken line; speaks it now if a tour shows a line collectTourLines missed. */
  clip(spoken: string): Clip {
    const file = this.file(spoken);
    if (!existsSync(file)) {
      console.warn(`Narrator: "${spoken}" was not spoken in advance; speaking it now (the video waits).`);
      this.synthesize([spoken]);
    }
    return { file, durationMs: wavDurationMs(file), spoken };
  }
}

/**
 * The spoken lines of a tour, found in its source file: every t.caption("...", { say: "..." }) and
 * t.finish("...") with literal text, plus the title card. Captions built at run time are spoken
 * when they come up (Narrator.clip warns).
 */
export function collectTourLines(tourFile: string, title: string, summary: string): string[] {
  const src = ts.createSourceFile(tourFile, readFileSync(tourFile, "utf8"), ts.ScriptTarget.Latest, true);
  const lines = [titleSpeech(title, summary)];
  const literal = (n: ts.Node | undefined): string | null => {
    if (!n) return null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = literal(n.left);
      const b = literal(n.right);
      return a !== null && b !== null ? a + b : null;
    }
    if (ts.isParenthesizedExpression(n)) return literal(n.expression);
    return null;
  };
  const sayOf = (n: ts.Node | undefined): string | null => {
    if (!n || !ts.isObjectLiteralExpression(n)) return null;
    for (const p of n.properties)
      if (ts.isPropertyAssignment(p) && p.name.getText(src) === "say") return literal(p.initializer);
    return null;
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const name = n.expression.name.text;
      if (name === "caption" || name === "finish") {
        const text = literal(n.arguments[0]);
        const say = sayOf(n.arguments[1]);
        const clean = (say ?? text)?.replace(/\s+/g, " ").trim();
        if (clean) lines.push(name === "finish" ? endSpeech(clean) : speechText(clean));
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return lines;
}
