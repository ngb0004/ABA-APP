"""Speaks narration lines for the how-to videos with Kokoro-82M (voice af_heart).

Reads a JSON list of {"id": ..., "text": ...} and writes <out-dir>/<id>.wav for each (24 kHz, mono,
16-bit PCM) plus a JSON report: {"<id>": {"seconds": .., "peak": .., "rms_dbfs": ..}}.

  python -I tutorials/tts/narrate.py --models .cache/tts/models --in lines.json \
      --out-dir .cache/tts/clips --report report.json
  python -I tutorials/tts/narrate.py --models .cache/tts/models --check

The text must already be the spoken form (tutorials/speech.ts applies the pronunciation map).
Leading and trailing silence is trimmed so a clip's sound starts at its first moment: the recorder
places each clip exactly where its caption appears. Run with -I (isolated mode).
"""

import argparse
import json
import math
import os
import sys

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

SAMPLE_RATE = 24000
LEAD_KEEP = int(0.015 * SAMPLE_RATE)  # keep 15 ms before the first sound
TAIL_KEEP = int(0.08 * SAMPLE_RATE)  # and 80 ms after the last


def load(models: str) -> Kokoro:
    return Kokoro(os.path.join(models, "kokoro-v1.0.onnx"), os.path.join(models, "voices-v1.0.bin"))


def speak(k: Kokoro, text: str, voice: str, speed: float, lang: str) -> np.ndarray:
    samples, sr = k.create(text, voice=voice, speed=speed, lang=lang)
    if sr != SAMPLE_RATE:
        raise SystemExit(f"Unexpected sample rate {sr}")
    a = np.asarray(samples, dtype=np.float32).reshape(-1)
    peak = float(np.max(np.abs(a))) if a.size else 0.0
    if peak <= 0:
        raise SystemExit(f"Silent output for: {text!r}")
    loud = np.nonzero(np.abs(a) > peak * 0.02)[0]
    a = a[max(0, loud[0] - LEAD_KEEP) : min(a.size, loud[-1] + TAIL_KEEP)]
    # Never clip: scale down a hot clip (the mix is loudness-normalized afterwards anyway).
    if peak > 0.97:
        a = a * (0.97 / peak)
    return a


def stats(a: np.ndarray) -> dict:
    rms = float(np.sqrt(np.mean(np.square(a, dtype=np.float64))))
    return {
        "seconds": round(a.size / SAMPLE_RATE, 4),
        "peak": round(float(np.max(np.abs(a))), 4),
        "rms_dbfs": round(20 * math.log10(max(rms, 1e-9)), 2),
    }


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--models", required=True)
    p.add_argument("--in", dest="inp")
    p.add_argument("--out-dir")
    p.add_argument("--report")
    p.add_argument("--voice", default="af_heart")
    p.add_argument("--speed", type=float, default=1.0)
    p.add_argument("--lang", default="en-us")
    p.add_argument("--check", action="store_true", help="speak a short test line and exit")
    args = p.parse_args()

    k = load(args.models)
    if args.check:
        s = stats(speak(k, "Yoma narration check.", args.voice, args.speed, args.lang))
        if not (0.8 < s["seconds"] < 4 and s["rms_dbfs"] > -40):
            raise SystemExit(f"Narration check failed: {s}")
        print(f"Narration check: {s['seconds']} s of speech, RMS {s['rms_dbfs']} dBFS")
        return

    if not (args.inp and args.out_dir and args.report):
        raise SystemExit("--in, --out-dir and --report are required")
    with open(args.inp, encoding="utf-8") as f:
        lines = json.load(f)
    os.makedirs(args.out_dir, exist_ok=True)
    report = {}
    for line in lines:
        cid, text = str(line["id"]), str(line["text"])
        if not cid.replace("-", "").isalnum():
            raise SystemExit(f"Bad clip id {cid!r}")
        a = speak(k, text, args.voice, args.speed, args.lang)
        out = os.path.join(args.out_dir, f"{cid}.wav")
        sf.write(out + ".part.wav", a, SAMPLE_RATE, subtype="PCM_16")
        os.replace(out + ".part.wav", out)
        report[cid] = stats(a)
        print(f"  {report[cid]['seconds']:5.2f} s  {text[:70]}", file=sys.stderr)
    with open(args.report, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1)


if __name__ == "__main__":
    main()
