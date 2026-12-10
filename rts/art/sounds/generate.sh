#!/usr/bin/env bash
# Regenerates the game's sound effects with the ElevenLabs sound-effects API, then trims, levels and
# shrinks them into public/sounds. Needs ELEVENLABS_API_KEY (or a proxy that adds it) and ffmpeg.
# Each line of prompts.txt is: name|seconds|description
set -euo pipefail
cd "$(dirname "$0")"
out=../../public/sounds
tmp=$(mktemp -d)
while IFS='|' read -r name secs text; do
  [ -z "$name" ] && continue
  body=$(printf '{"text":%s,"duration_seconds":%s,"prompt_influence":0.55}' "$(printf '%s' "$text" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))')" "$secs")
  for try in 1 2 3 4 5; do
    code=$(curl -s -o "$tmp/$name.mp3" -w '%{http_code}' -X POST https://api.elevenlabs.io/v1/sound-generation \
      -H 'Content-Type: application/json' -H "xi-api-key: ${ELEVENLABS_API_KEY:-proxy}" -d "$body")
    [ "$code" = 200 ] && break
    sleep 5
  done
  echo "$name $code"
  if [ "$name" = ambient ]; then
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "loudnorm=I=-24,afade=t=in:d=1,areverse,afade=t=in:d=1,areverse" -b:a 56k "$out/$name.mp3"
  else
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5,areverse,silenceremove=start_periods=1:start_threshold=-55dB,afade=t=in:d=0.05,areverse" \
      -b:a 64k "$out/$name.mp3"
  fi
done < prompts.txt
rm -rf "$tmp"
