#!/usr/bin/env bash
# Encode background video variants from the owner's original file.
# Usage: scripts/encode_video.sh [path-to-original]
# Produces: bg.mp4 (<=8MB), bg.webm, bg-mobile.mp4 (<=3MB), bg-poster.jpg (<=150KB)
set -euo pipefail

SRC="${1:-apps/web/public/media/source/bg-original.mp4}"
OUT_DIR="$(dirname "$SRC")"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg not available; skipping encode. Site will fall back to poster/gradient."
  exit 0
fi

echo "Encoding desktop H.264 (target < 8MB)..."
ffmpeg -y -hide_banner -loglevel error -i "$SRC" \
  -vf "scale='min(1920,iw)':-2" \
  -c:v libx264 -crf 28 -preset slow -an \
  -maxrate 1150k -bufsize 2300k \
  -movflags +faststart -pix_fmt yuv420p \
  "$OUT_DIR/bg.mp4"

echo "Encoding desktop WebM VP9..."
ffmpeg -y -hide_banner -loglevel error -i "$SRC" \
  -vf "scale='min(1920,iw)':-2" \
  -c:v libvpx-vp9 -crf 33 -b:v 0 -an \
  -row-mt 1 -deadline good -cpu-used 5 \
  "$OUT_DIR/bg.webm"

echo "Encoding mobile H.264 (960px, target < 3MB)..."
ffmpeg -y -hide_banner -loglevel error -i "$SRC" \
  -vf "scale=960:-2" \
  -c:v libx264 -crf 30 -preset medium -an \
  -maxrate 430k -bufsize 860k \
  -movflags +faststart -pix_fmt yuv420p \
  "$OUT_DIR/bg-mobile.mp4"

echo "Extracting poster frame (< 150KB)..."
ffmpeg -y -hide_banner -loglevel error -ss 00:00:00.5 -i "$SRC" \
  -frames:v 1 -vf "scale=1600:-2" -q:v 6 \
  "$OUT_DIR/bg-poster.jpg"

# Shrink poster if needed
SIZE=$(stat -c%s "$OUT_DIR/bg-poster.jpg" || echo 999999)
if [ "$SIZE" -gt 150000 ]; then
  ffmpeg -y -hide_banner -loglevel error -ss 00:00:00.5 -i "$SRC" \
    -frames:v 1 -vf "scale=1200:-2" -q:v 8 \
    "$OUT_DIR/bg-poster.jpg"
fi

echo "Done. Sizes:"
ls -la "$OUT_DIR"/bg.mp4 "$OUT_DIR"/bg.webm "$OUT_DIR"/bg-mobile.mp4 "$OUT_DIR"/bg-poster.jpg 2>/dev/null || true
