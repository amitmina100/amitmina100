#!/usr/bin/env bash
# Speaks the unit voice lines in voices.txt with ElevenLabs text-to-speech, then trims and levels
# them into public/sounds. Needs ELEVENLABS_API_KEY (or a proxy that adds it) and ffmpeg.
set -euo pipefail
cd "$(dirname "$0")"
out=../../public/sounds
tmp=$(mktemp -d)
grep -v '^#' voices.txt | while IFS='|' read -r name voice text meaning; do
  [ -z "$name" ] && continue
  [ -n "${ONLY:-}" ] && [ "${name#$ONLY}" = "$name" ] && continue
  body=$(python3 -c 'import json,sys;print(json.dumps({"text":sys.argv[1],"model_id":"eleven_turbo_v2_5","language_code":"tr","voice_settings":{"stability":0.45,"similarity_boost":0.75,"style":0.35}}))' "$text")
  for try in 1 2 3 4 5; do
    code=$(curl -s -o "$tmp/$name.mp3" -w '%{http_code}' -X POST "https://api.elevenlabs.io/v1/text-to-speech/$voice?output_format=mp3_44100_128" \
      -H 'Content-Type: application/json' -H "xi-api-key: ${ELEVENLABS_API_KEY:-proxy}" -d "$body")
    [ "$code" = 200 ] && break
    sleep 5
  done
  echo "$name $code"
  # a little warmth and a small room, so they sit in the world rather than in a studio
  ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
    -af "silenceremove=start_periods=1:start_threshold=-50dB,highpass=f=90,lowpass=f=7500,equalizer=f=250:t=q:w=1:g=2,aecho=0.8:0.5:35|60:0.18|0.1,loudnorm=I=-17:TP=-2,areverse,silenceremove=start_periods=1:start_threshold=-55dB,afade=t=in:d=0.06,areverse" \
    -b:a 64k "$out/$name.mp3"
done
rm -rf "$tmp"
