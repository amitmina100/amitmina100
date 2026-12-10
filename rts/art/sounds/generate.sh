#!/usr/bin/env bash
# Regenerates the game's sound effects with the ElevenLabs sound-effects API, then trims, levels and
# shrinks them into public/sounds. Needs ELEVENLABS_API_KEY (or a proxy that adds it) and ffmpeg.
# Each line of a prompt list is: name|seconds|description
#   ./generate.sh                 unit, work and alert sounds (prompts.txt)
#   ./generate.sh buildings.txt   the sound each building plays when selected
#   ./generate.sh selection.txt   scout and animal selection sounds
#   ./generate.sh orders.txt      siege engines taking an order (spoken lines: voices.sh)
set -euo pipefail
cd "$(dirname "$0")"
out=../../public/sounds
list=${1:-prompts.txt}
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
  if [ "$name" = bld_barracks ]; then
    # one drum strike taken from the take, played twice like a herald's announcement, then made heavy and loud
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -t 0.6 -af "afade=t=out:st=0.3:d=0.3" "$tmp/hit.wav"
    ffmpeg -nostdin -loglevel error -y -i "$tmp/hit.wav" -i "$tmp/hit.wav" -ac 1 -ar 44100 -filter_complex \
      "[1]adelay=550[b];[0][b]amix=inputs=2:duration=longest:normalize=0,apad=pad_dur=1.2,aecho=0.8:0.75:70|160|290|430:0.45|0.3|0.2|0.12,lowshelf=f=80:g=8,equalizer=f=2500:t=q:w=1:g=3,acompressor=threshold=-20dB:ratio=4:attack=5:release=150:makeup=6,loudnorm=I=-11:TP=-1:LRA=7,volume=8dB,alimiter=limit=0.93,areverse,silenceremove=start_periods=1:start_threshold=-55dB,afade=t=in:d=0.25,areverse" \
      -b:a 64k "$out/$name.mp3"
  elif [ "${name#bld_}" != "$name" ] || [ "${name#sel_}" != "$name" ] || [ "${name#ord_}" != "$name" ]; then
    # selection sounds keep their quiet tails, so trim gently
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "silenceremove=start_periods=1:start_threshold=-60dB,loudnorm=I=-16:TP=-1.5,areverse,silenceremove=start_periods=1:start_threshold=-65dB,afade=t=in:d=0.05,areverse" \
      -b:a 64k "$out/$name.mp3"
  elif [ "${name#butcher}" != "$name" ]; then
    # butchering: dull thumps only, the top end cut hard and every attack rounded off
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "silenceremove=start_periods=1:start_threshold=-50dB,lowpass=f=2200,lowpass=f=2600,highpass=f=60,equalizer=f=1800:t=q:w=1.5:g=-4,lowshelf=f=150:g=3,afade=t=in:curve=qsin:d=0.03,loudnorm=I=-21:TP=-4,alimiter=limit=0.4:attack=3:release=60:level=false,areverse,silenceremove=start_periods=1:start_threshold=-58dB,afade=t=in:d=0.12,areverse" \
      -b:a 64k "$out/$name.mp3"
  elif [ "${name#farm}" != "$name" ]; then
    # heard over and over while villagers farm: dull the top end and hold the peaks down
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "silenceremove=start_periods=1:start_threshold=-50dB,lowpass=f=4500,highpass=f=70,equalizer=f=3000:t=q:w=1.2:g=-4,afade=t=in:d=0.012,loudnorm=I=-19:TP=-3,alimiter=limit=0.5:attack=1:release=40:level=false,areverse,silenceremove=start_periods=1:start_threshold=-58dB,afade=t=in:d=0.08,areverse" \
      -b:a 64k "$out/$name.mp3"
  elif [ "$name" = ambient ]; then
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "loudnorm=I=-24,afade=t=in:d=1,areverse,afade=t=in:d=1,areverse" -b:a 56k "$out/$name.mp3"
  else
    ffmpeg -nostdin -loglevel error -y -i "$tmp/$name.mp3" -ac 1 -ar 44100 \
      -af "silenceremove=start_periods=1:start_threshold=-45dB,loudnorm=I=-16:TP=-1.5,areverse,silenceremove=start_periods=1:start_threshold=-55dB,afade=t=in:d=0.05,areverse" \
      -b:a 64k "$out/$name.mp3"
  fi
done < "$list"
rm -rf "$tmp"
