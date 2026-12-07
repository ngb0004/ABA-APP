#!/usr/bin/env bash
# One-time, idempotent set-up for the how-to video narrator (Kokoro-82M, voice af_heart):
#   1. a Python virtual environment in .cache/tts/venv with the pinned packages in requirements.txt,
#   2. the two model files, downloaded from a fixed Hugging Face commit and checked by SHA-256.
# Runs in a few seconds when everything is already in place. Nothing here is committed: .cache/ is
# gitignored. Override the location with TTS_DIR=/some/dir (used to test a set-up from scratch).
# Usage: bash tutorials/tts/setup.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
TTS_DIR="${TTS_DIR:-$ROOT/.cache/tts}"
VENV="$TTS_DIR/venv"
MODELS="$TTS_DIR/models"

# fastrtc/kokoro-onnx on Hugging Face, pinned to one commit (the files never change under us).
REPO="https://huggingface.co/fastrtc/kokoro-onnx/resolve/8d07950c9b6c87ce6809e9bba7bd494336217c2a"
FILES=(
  "kokoro-v1.0.onnx 7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5"
  "voices-v1.0.bin bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"
)

pick_python() {
  if [ -n "${TTS_PYTHON:-}" ]; then echo "$TTS_PYTHON"; return; fi
  for p in python3.13 python3.12 python3.11 python3; do
    if command -v "$p" > /dev/null; then echo "$p"; return; fi
  done
  echo "No python3 found (Python 3.11-3.13 is needed)" >&2
  exit 1
}

mkdir -p "$TTS_DIR" "$MODELS"

# 1. Python packages. The stamp holds a hash of requirements.txt: a changed pin reinstalls.
REQ_HASH="$(sha256sum "$HERE/requirements.txt" | cut -d' ' -f1)"
STAMP="$VENV/.requirements.sha256"
if [ ! -x "$VENV/bin/python" ] || [ "$(cat "$STAMP" 2> /dev/null)" != "$REQ_HASH" ]; then
  PY="$(pick_python)"
  echo "Setting up the narrator's Python environment in $VENV (using $($PY --version))"
  rm -rf "$VENV"
  "$PY" -I -m venv "$VENV"
  "$VENV/bin/python" -I -m pip install --quiet --disable-pip-version-check --require-virtualenv \
    --only-binary=:all: -r "$HERE/requirements.txt"
  "$VENV/bin/python" -I -m pip check --disable-pip-version-check
  echo "$REQ_HASH" > "$STAMP"
else
  echo "Narrator Python environment is up to date ($VENV)"
fi

# 2. Model files, checked by SHA-256 every time (a damaged file is downloaded again).
for entry in "${FILES[@]}"; do
  read -r name sum <<< "$entry"
  file="$MODELS/$name"
  if [ -f "$file" ] && [ "$(sha256sum "$file" | cut -d' ' -f1)" = "$sum" ]; then
    echo "Model file $name is in place and checks out"
    continue
  fi
  echo "Downloading $name (Kokoro-82M, Apache-2.0)"
  rm -f "$file.part"
  curl -fsSL --retry 3 --retry-delay 2 -o "$file.part" "$REPO/$name"
  got="$(sha256sum "$file.part" | cut -d' ' -f1)"
  if [ "$got" != "$sum" ]; then
    rm -f "$file.part"
    echo "SHA-256 mismatch for $name: expected $sum, got $got" >&2
    exit 1
  fi
  mv "$file.part" "$file"
done

# 3. A two-word smoke test: the voice loads and speaks.
"$VENV/bin/python" -I "$HERE/narrate.py" --check --models "$MODELS"
echo "Narrator ready: $TTS_DIR"
