// Voice engines for the interviewer.
//
// Text-to-speech (interviewer voice), same interface for both engines:
//   begin() / feed(textChunk) / end() for streamed text, say(text), finished(), cancel()
//   elevenTts: ElevenLabs Flash, fetched sentence by sentence, played in order.
//   spokenText(): the sentences that actually started playing (for interruptions).
//   browserTts: the browser's speechSynthesis (fallback).
//
// Speech-to-text (candidate), same interface for both engines:
//   start(), finish() -> Promise<string>, stop(), listening
//   elevenStt: ElevenLabs Scribe realtime over WebSocket (live captions). The answer's
//              audio is also kept locally, so if the WebSocket fails the answer is sent
//              to Scribe's batch endpoint instead.
//   browserStt: Web Speech API (fallback, Chrome/Edge only).

import { api } from "./api.js";
import { smartTurn } from "./smart-turn.js";

// Set by app.js: UI callbacks and settings.
export const hooks = {
  setOrb: () => {},
  setStatus: () => {},
  onLive: () => {},          // ({final, interim, note})
  onLevel: () => {},         // (0..1)
  onAutoEnd: () => {},       // candidate stopped talking
  warn: () => {},            // (message)
  rate: () => 1,
  voice: () => "",
  silenceMs: () => 2000,      // patience when the answer sounds unfinished
  onFirstSound: () => {},     // (kind: "filler" | "reply") first audio of an interviewer turn
  onPause: () => {},          // (text) short pause after a finished-sounding sentence: prepare a reply
  onResume: () => {},         // the candidate kept talking: drop the prepared reply
  noSpeechMs: () => 9000,     // how long to wait for the candidate to start before nudging
  onNoSpeech: () => {},       // the candidate hasn't said anything since listening started
  onTurnGuess: () => {},      // ({probability, ms, text, wait}) the end-of-turn model's read of a pause
};

// ======================================================= end-of-turn timing
// How long a pause ends the answer depends on what the candidate just said:
// a finished-sounding sentence ends quickly, a trailing "and…" waits, "let me think" waits longer.

const FAST_END_MS = 700;
const PAUSE_MS = 250;       // silence after which a reply is prepared (speculatively)
const THINKING_MS = 7000;
const TRAILING = /\b(and|but|so|because|cause|or|um+|uh+|er+|erm|like|the|a|an|to|of|with|that|which|who|then|if|when|while|my|our|their|we|i|i'm|is|was|were|are|for|in|on|at|from|by|about|basically|actually|kind of|sort of|you know)$/i;
const THINKING = /\b(let me think|let me see|give me a (second|sec|moment|minute)|hold on|one (second|sec|moment)|just a (second|sec|moment)|good question|tough question|hmm+|that's a (good|tough|hard|great) (one|question))$/i;

// With the end-of-turn model (smart-turn.js), which hears how the sentence sounds:
const TURN_CHECK_MS = 100;  // run the model on the first quiet 100 ms chunk of a pause
const QUICK_END_MS = 300;   // the model is confident they've finished, and the words agree
const UNSURE_END_MS = 1200; // the model and the words disagree

// How long a pause ends the answer, given the words so far and (if available) the model's
// probability that the turn is complete. Without the model: the timing rules above.
export function endOfTurnWait(text, live, probability) {
  const base = live ? endOfTurnMs(text) : hooks.silenceMs();
  if (probability == null || base === THINKING_MS) return base;
  if (!live) return probability >= 0.75 ? 500 : probability >= 0.5 ? 1000 : base; // no captions to go on
  const wordsDone = base === FAST_END_MS;
  if (probability >= 0.75) return wordsDone ? QUICK_END_MS : UNSURE_END_MS;
  if (probability >= 0.5) return wordsDone ? FAST_END_MS : UNSURE_END_MS;
  return wordsDone ? UNSURE_END_MS : base;
}

export function endOfTurnMs(text) {
  const t = (text || "").trim().toLowerCase().replace(/[\s.,!?…-]+$/, "");
  if (!t) return hooks.silenceMs();
  if (THINKING.test(t)) return THINKING_MS;
  if (TRAILING.test(t)) return hooks.silenceMs();
  return FAST_END_MS;
}

// ======================================================= barge-in (candidate interrupts)
// While the interviewer is thinking or speaking, watch the mic. The browser's echo
// cancellation removes most of the interviewer's own voice; the threshold also adapts to
// whatever echo is left. Sustained speech (~0.4 s) triggers onTrigger(preroll), where
// preroll is the last 0.8 s of audio so the candidate's first words aren't lost.

export const bargeIn = {
  enabled: true,
  armed: false,
  onTrigger: null,
  ring: [],
  score: 0,
  floor: 0.008,
  armedAt: 0,

  arm(cb) {
    if (!this.enabled || !audioGraph.worklet) return;
    this.armed = true; this.onTrigger = cb; this.score = 0; this.armedAt = performance.now();
  },
  disarm() { this.armed = false; this.onTrigger = null; this.score = 0; },

  push({ pcm, rms }) {
    this.ring.push(pcm);
    if (this.ring.length > 15) this.ring.shift();
    if (!this.armed) return;
    hooks.onLevel(Math.min(1, rms / 0.15));
    const threshold = Math.max(0.03, this.floor * 3.5);
    if (rms > threshold && performance.now() - this.armedAt > 300) {
      this.score += 1;
      if (this.score >= 4) {
        const cb = this.onTrigger;
        this.disarm();
        cb?.(this.ring.slice(-8));
      }
    } else {
      this.score = Math.max(0, this.score - 0.5); // brief dips between syllables don't reset it
      if (rms <= threshold) this.floor = this.floor * 0.92 + rms * 0.08; // learn residual echo / room noise
    }
  },
};

const SENTENCE = /^([\s\S]*?[.!?])(\s+)/;
// The first chunk of a reply may stop at a comma once it has 6+ words, so audio starts sooner.
const FIRST_CLAUSE = /^((?:\S+\s+){5,}?\S+?[,;:—–])(\s+)/;

// ======================================================= audio graph
// One AudioContext for: mic -> PCM worklet (STT), and mic + interviewer voice -> recording.

export const audioGraph = {
  ctx: null,
  worklet: null,
  recDest: null,
  ttsEl: new Audio(),
  onChunk: null,

  async init(stream) {
    this.ctx = new AudioContext();
    await this.ctx.resume();
    this.recDest = this.ctx.createMediaStreamDestination();

    // Interviewer voice: route the <audio> element through the graph so it's recorded too.
    const ttsSrc = this.ctx.createMediaElementSource(this.ttsEl);
    ttsSrc.connect(this.ctx.destination);
    ttsSrc.connect(this.recDest);

    if (stream && stream.getAudioTracks().length) {
      const mic = this.ctx.createMediaStreamSource(stream);
      mic.connect(this.recDest);
      await this.ctx.audioWorklet.addModule("pcm-worklet.js");
      this.worklet = new AudioWorkletNode(this.ctx, "pcm-capture");
      mic.connect(this.worklet);
      this.worklet.connect(this.ctx.destination); // outputs silence; keeps the node running
      this.worklet.port.onmessage = (e) => { bargeIn.push(e.data); this.onChunk?.(e.data); };
    }
  },

  // The context and output node for streamed interviewer audio (created on demand in test
  // candidate mode, where there's no microphone pipeline).
  voiceOut() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    if (!this.out) {
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
      if (this.recDest) this.out.connect(this.recDest);
    }
    return this.out;
  },

  // Add a remote audio track (the avatar's voice) to the recording.
  addRecordingTrack(track) {
    if (!this.ctx || !this.recDest) return;
    try { this.ctx.createMediaStreamSource(new MediaStream([track])).connect(this.recDest); } catch (e) { console.warn(e); }
  },

  // Mixed audio track (candidate + interviewer) for MediaRecorder.
  recordingTracks() {
    return this.recDest ? this.recDest.stream.getAudioTracks() : [];
  },

  close() {
    this.ctx?.close().catch(() => {});
  },
};

// ======================================================= shared TTS plumbing

export function makeQueueTts(speakOne) {
  return {
    buffer: "",
    queue: [],
    playing: false,
    streamDone: true,
    waiters: [],
    gen: 0,
    spoken: "",
    played: [],
    filler: null,      // promise of a filler sound ("Mm-hm.") playing before the reply
    sounded: false,
    gate: Promise.resolve(), // while held, audio is prepared but not played
    openGate: null,
    chunks: 0,

    deferred: [],      // while held, only the first chunk is voiced; the rest waits for release

    hold() { this.gate = new Promise((r) => (this.openGate = r)); },
    // Pause (test candidate mode): no new sentence starts until resume(). Separate from
    // hold(), which speculative replies use, so starting a new reply doesn't undo a pause.
    pauseGate: Promise.resolve(),
    openPause: null,
    pause() { if (!this.openPause) this.pauseGate = new Promise((r) => (this.openPause = r)); },
    resume() { this.openPause?.(); this.openPause = null; this.pauseGate = Promise.resolve(); },
    release() {
      this.openGate?.(); this.openGate = null; this.gate = Promise.resolve();
      const later = this.deferred; this.deferred = [];
      for (const [text, previous] of later) this.queue.push(speakOne.prepare(text, previous, this));
      if (later.length) this.pump();
    },

    begin() { this.deferred = []; this.release(); this.buffer = ""; this.streamDone = false; this.spoken = ""; this.played = []; this.sounded = false; this.chunks = 0; speakOne.begin?.(); },
    spokenText() { return this.played.join(" "); },
    // Play a short pre-made sound right away while the reply is still being written.
    playFiller(blob) {
      if (this.playing || this.played.length || this.openGate || this.openPause || !speakOne.playFiller) return false;
      if (!this.sounded) { this.sounded = true; hooks.onFirstSound("filler"); }
      hooks.setOrb("speaking");
      this.filler = speakOne.playFiller(blob).then(() => { if (!this.playing) hooks.setOrb("thinking"); });
      return true;
    },
    feed(text) {
      this.buffer += text;
      let m;
      if (!this.chunks && !this.buffer.match(SENTENCE) && (m = this.buffer.match(FIRST_CLAUSE))) {
        this.enqueue(m[1]);
        this.buffer = this.buffer.slice(m[0].length);
      }
      while ((m = this.buffer.match(SENTENCE))) {
        this.enqueue(m[1]);
        this.buffer = this.buffer.slice(m[0].length);
      }
    },
    end() { this.enqueue(this.buffer); this.buffer = ""; this.streamDone = true; speakOne.end?.(); this.check(); },
    say(text) { this.begin(); this.feed(text + " "); this.end(); return this.finished(); },

    enqueue(text) {
      text = text.trim();
      if (!text) return;
      this.chunks++;
      const previous = this.spoken;
      this.spoken += (this.spoken ? " " : "") + text;
      // Start fetching right away so audio for later sentences is ready when needed.
      // A held (speculative) reply may be thrown away: don't pay for more than its first chunk yet.
      if (this.openGate && this.chunks > 1) { this.deferred.push([text, previous]); return; }
      this.queue.push(speakOne.prepare(text, previous, this));
      this.pump();
    },

    async pump() {
      if (this.playing) return;
      this.playing = true;
      const gen = this.gen;
      await this.gate;
      if (this.filler) { await this.filler; this.filler = null; }
      while (this.queue.length && gen === this.gen) {
        await this.pauseGate;
        if (gen !== this.gen) break;
        const item = this.queue.shift();
        const ready = await speakOne.ready?.(item);
        await this.pauseGate;
        if (gen !== this.gen) break;
        hooks.setOrb("speaking");
        this.played.push(item.text);
        if (this.played.length === 1) hooks.onFirstSound("reply");
        await speakOne.play(item, ready);
      }
      if (gen === this.gen) { this.playing = false; this.check(); }
    },

    finished() { return new Promise((resolve) => { this.waiters.push(resolve); this.check(); }); },
    check() {
      if (this.streamDone && !this.playing && !this.queue.length && !this.deferred.length && this.waiters.length) {
        const w = this.waiters; this.waiters = [];
        const done = () => w.forEach((r) => r());
        // Engines that play remotely (the avatar) report when the last audio has really finished.
        const drain = speakOne.drain?.();
        if (drain) drain.then(done); else done();
      }
    },
    cancel() {
      this.gen++;
      for (const item of this.queue) speakOne.discard?.(item);
      this.queue = [];
      this.buffer = "";
      this.playing = false;
      this.streamDone = true;
      this.filler = null;
      this.deferred = [];
      this.release();
      speakOne.stop();
      this.check();
    },
  };
}

// Freeze and unfreeze audio that's playing right now (test candidate pause). Streamed audio
// and the recording run on the AudioContext; a downloaded sentence plays in the <audio>
// element; the browser voice is speechSynthesis.
let elWasPlaying = false;
export function pauseAudio() {
  audioGraph.ctx?.suspend().catch(() => {});
  const el = audioGraph.ttsEl;
  elWasPlaying = Boolean(el.src) && !el.paused && !el.ended;
  if (elWasPlaying) el.pause();
  if (typeof speechSynthesis !== "undefined" && speechSynthesis.speaking) speechSynthesis.pause();
}
export function resumeAudio() {
  audioGraph.ctx?.resume().catch(() => {});
  if (elWasPlaying) audioGraph.ttsEl.play().catch(() => {});
  elWasPlaying = false;
  if (typeof speechSynthesis !== "undefined" && speechSynthesis.paused) speechSynthesis.resume();
}

// ======================================================= browser TTS

function browserSpeak(text) {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    const v = speechSynthesis.getVoices().find((x) => x.name === hooks.voice());
    if (v) u.voice = v;
    u.rate = hooks.rate();
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(watchdog); resolve(); } };
    // Some browsers occasionally never fire onend, which would stall the interview.
    const watchdog = setTimeout(finish, 4000 + (text.split(/\s+/).length * 650) / u.rate);
    u.onend = finish;
    u.onerror = finish;
    speechSynthesis.speak(u);
  });
}

export const browserTts = makeQueueTts({
  prepare: (text) => ({ text }),
  play: (item) => browserSpeak(item.text),
  stop: () => speechSynthesis.cancel(),
});

export function browserVoices() {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
  const preferred = ["Google US English", "Samantha", "Microsoft Aria", "Microsoft Jenny", "Daniel", "Google UK English Female"];
  const best = preferred.map((n) => voices.find((v) => v.name.includes(n))).find(Boolean) || voices[0];
  return voices.map((v) => ({ id: v.name, name: `${v.name} (${v.lang})`, preferred: v === best }));
}

// ======================================================= ElevenLabs TTS

let stopCurrentAudio = null;

function playBlob(blob) {
  return new Promise((resolve) => {
    const el = audioGraph.ttsEl;
    const url = URL.createObjectURL(blob);
    const done = () => {
      el.onended = el.onerror = null;
      URL.revokeObjectURL(url);
      stopCurrentAudio = null;
      resolve();
    };
    stopCurrentAudio = () => { el.pause(); done(); };
    el.onended = done;
    el.onerror = done;
    el.src = url;
    el.play().catch(done);
  });
}

// ElevenLabs plans cap concurrent requests (429 when exceeded), so prefetch at most
// two sentences at a time and retry briefly on 429.
const TTS_CONCURRENCY = 2;
let ttsInFlight = 0;
const ttsWaiting = [];

export async function withTtsSlot(fn) {
  if (ttsInFlight >= TTS_CONCURRENCY) await new Promise((r) => ttsWaiting.push(r));
  ttsInFlight++;
  try {
    return await fn();
  } finally {
    ttsInFlight--;
    ttsWaiting.shift()?.();
  }
}

export async function fetchTts(body) {
  for (let attempt = 0; ; attempt++) {
    const r = await api("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.ok) return r.blob();
    if (r.status === 429 && attempt < 4) {
      await new Promise((res) => setTimeout(res, 300 * (attempt + 1)));
      continue;
    }
    throw new Error((await r.json().catch(() => ({}))).error || `TTS failed (${r.status})`);
  }
}

// Streamed playback: the sentence's audio (raw 24 kHz PCM) starts playing as soon as the first
// bytes arrive, instead of after the whole sentence has been generated and downloaded.
const PCM_RATE = 24000;
const START_BUFFER_S = 0.08; // audio to have in hand before starting, so playback doesn't stutter

function openPcmStream(body) {
  const s = { chunks: [], seconds: 0, done: false, error: null, listeners: new Set(), controller: new AbortController() };
  const notify = () => s.listeners.forEach((f) => f());
  withTtsSlot(async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await api("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, format: "pcm_24000" }), signal: s.controller.signal });
      if (r.status === 429 && attempt < 4) { await new Promise((res) => setTimeout(res, 300 * (attempt + 1))); continue; }
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `TTS failed (${r.status})`);
      const reader = r.body.getReader();
      let carry = null; // an odd trailing byte, completed by the next network chunk
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        let bytes = value;
        if (carry) { const m = new Uint8Array(carry.length + bytes.length); m.set(carry); m.set(bytes, carry.length); bytes = m; carry = null; }
        const even = bytes.length & ~1;
        if (even < bytes.length) carry = bytes.slice(even);
        if (!even) continue;
        const pcm = new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + even));
        const f = new Float32Array(pcm.length);
        for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
        s.chunks.push(f);
        s.seconds += f.length / PCM_RATE;
        notify();
      }
      return;
    }
  }).catch((e) => { if (e.name !== "AbortError") s.error = e; })
    .finally(() => { s.done = true; notify(); });
  s.firstAudio = new Promise((resolve) => {
    const check = () => { if (s.seconds >= START_BUFFER_S || s.done) { s.listeners.delete(check); resolve(); } };
    s.listeners.add(check);
    check();
  });
  return s;
}

function playPcmStream(s) {
  const out = audioGraph.voiceOut();
  const ctx = audioGraph.ctx;
  return new Promise((resolve) => {
    let i = 0, next = 0, finished = false, timer = null;
    const sources = [];
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      s.listeners.delete(schedule);
      stopCurrentAudio = null;
      resolve();
    };
    function schedule() {
      while (i < s.chunks.length) {
        const f = s.chunks[i++];
        const buf = ctx.createBuffer(1, f.length, PCM_RATE);
        buf.copyToChannel(f, 0);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(out);
        const t = Math.max(next, ctx.currentTime + 0.02);
        src.start(t);
        next = t + buf.duration;
        sources.push(src);
      }
      if (s.done && !timer) {
        // Poll the audio clock rather than a fixed timeout: it stops while the context is
        // suspended (pause), so the sentence only counts as finished once really heard.
        const poll = () => { if (finished) return; if (ctx.currentTime >= next - 0.01) done(); else timer = setTimeout(poll, 40); };
        timer = setTimeout(poll, 40);
      }
    }
    stopCurrentAudio = () => {
      for (const src of sources) { try { src.stop(); } catch {} }
      s.controller.abort();
      done();
    };
    s.listeners.add(schedule);
    schedule();
  });
}

const canStream = () => typeof AudioContext === "function" && typeof ReadableStream === "function";

export const elevenTts = makeQueueTts({
  prepare(text, previousText) {
    const body = { text, previousText, voiceId: hooks.voice(), speed: hooks.rate() };
    if (elevenTts.streamingOn && canStream()) return { text, stream: openPcmStream(body) };
    const audio = withTtsSlot(() => fetchTts(body)).catch((e) => e);
    return { text, audio };
  },
  ready: (item) => (item.stream ? item.stream.firstAudio : item.audio),
  playFiller: (blob) => playBlob(blob),
  async play(item, result) {
    if (item.stream) {
      if (item.stream.chunks.length) return playPcmStream(item.stream);
      if (item.stream.error) result = item.stream.error;
      else return; // nothing to say (empty audio)
    }
    if (result instanceof Blob) return playBlob(result);
    // ElevenLabs failed for this sentence: say it with the browser voice so the interview continues.
    hooks.warn(`ElevenLabs voice error: ${result.message}. Using the browser voice for now.`);
    return browserSpeak(item.text);
  },
  discard(item) { item.stream?.controller.abort(); },
  stop() { stopCurrentAudio?.(); },
});
elevenTts.streamingOn = true; // set by app.js from the settings

// Short backchannel sounds, generated once per voice at the start of an interview.
const FILLER_TEXTS = ["Mm-hm.", "Okay.", "Mm.", "Right."];
export const fillers = {
  voice: null,
  blobs: [],
  last: -1,
  // format: undefined (MP3, played here) or "pcm_24000" (sent to the avatar).
  async load(format) {
    const key = `${hooks.voice()}|${format || "mp3"}`;
    if (this.voice === key && this.blobs.length) return;
    this.voice = key; this.blobs = [];
    const results = await Promise.all(FILLER_TEXTS.map((text) =>
      withTtsSlot(() => fetchTts({ text, voiceId: hooks.voice(), speed: hooks.rate(), format })).catch(() => null)));
    if (this.voice === key) this.blobs = results.filter(Boolean);
  },
  pick() {
    if (!this.blobs.length) return null;
    let i = Math.floor(Math.random() * this.blobs.length);
    if (i === this.last && this.blobs.length > 1) i = (i + 1) % this.blobs.length;
    this.last = i;
    return this.blobs[i];
  },
};

// ======================================================= end-of-answer detection (local VAD)
// Shared by ElevenLabs STT: the answer ends after a pause (length from endOfTurnMs) once speech was heard.

function makeVad() {
  return {
    heard: false,
    lastVoice: 0,
    noise: 0.004,
    reset() { this.heard = false; this.lastVoice = performance.now(); },
    push(rms) {
      const threshold = Math.max(0.012, this.noise * 3);
      if (rms > threshold) {
        this.heard = true;
        this.lastVoice = performance.now();
      } else {
        this.noise = this.noise * 0.95 + rms * 0.05; // track background noise
      }
      hooks.onLevel(Math.min(1, rms / 0.15));
    },
    silentFor() { return performance.now() - this.lastVoice; },
  };
}

// ======================================================= ElevenLabs STT

const FATAL_STT = ["auth_error", "quota_exceeded", "unaccepted_terms", "invalid_request", "resource_exhausted"];

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const elevenStt = {
  listening: false,
  realtimeDisabled: false,   // after a failure, use batch transcription for the rest of the interview
  ws: null,
  live: false,               // realtime session healthy for this answer
  committed: [],
  partial: "",
  pcm: [],                   // this answer's audio, for the batch fallback
  pending: [],               // audio captured before the WebSocket was ready
  vad: makeVad(),
  ticker: null,
  startedAt: 0,
  lastTextAt: 0,
  commitWaiter: null,

  get available() { return Boolean(audioGraph.worklet); },
  paused: null,
  turnGuess: null,           // {probability, at}: the end-of-turn model's read of the current pause
  predicting: false,
  currentText() { return [...this.committed, this.partial].join(" ").replace(/\s+/g, " ").trim(); },
  speechEndedAt() { return this.vad.heard ? this.vad.lastVoice : 0; },

  // preroll: audio captured just before listening started (when the candidate interrupted).
  start(preroll = []) {
    this.listening = true;
    this.committed = [];
    this.partial = "";
    this.pcm = [...preroll];
    this.pending = [...preroll];
    this.live = false;
    this.startedAt = this.lastTextAt = performance.now();
    this.vad.reset();
    this.paused = null;
    this.turnGuess = null;
    if (preroll.length) this.vad.heard = true;
    this.render();
    audioGraph.onChunk = (d) => this.onChunk(d);
    this.ticker = setInterval(() => this.checkEnd(), 100);
    if (!this.realtimeDisabled) this.connect();
  },

  async connect() {
    try {
      const r = await api("/api/stt-token", { method: "POST" });
      const data = await r.json();
      if (!r.ok || !data.token) throw new Error(data.error || "no token");
      if (!this.listening) return;
      const params = new URLSearchParams({
        model_id: data.modelId,
        token: data.token,
        audio_format: "pcm_16000",
        commit_strategy: "vad",
        vad_silence_threshold_secs: "0.5",
        language_code: "en",
      });
      const ws = new WebSocket(`${data.wsBase}/v1/speech-to-text/realtime?${params}`);
      this.ws = ws;
      ws.onmessage = (e) => this.onMessage(ws, JSON.parse(e.data));
      ws.onerror = () => this.realtimeFailed(ws, "connection error");
      ws.onclose = () => { if (this.ws === ws && this.listening && this.live) this.realtimeFailed(ws, "connection closed"); };
    } catch (e) {
      this.realtimeFailed(null, e.message);
    }
  },

  onMessage(ws, m) {
    if (ws !== this.ws) return;
    switch (m.message_type) {
      case "session_started":
        this.live = true;
        for (const chunk of this.pending) this.send(chunk);
        this.pending = [];
        break;
      case "partial_transcript":
        this.partial = m.text || "";
        this.lastTextAt = performance.now();
        this.render();
        break;
      case "committed_transcript":
        if (m.text?.trim()) this.committed.push(m.text.trim());
        this.partial = "";
        this.lastTextAt = performance.now();
        this.render();
        this.commitWaiter?.();
        break;
      default:
        if (m.error) {
          console.warn("Scribe:", m.message_type, m.error);
          if (FATAL_STT.includes(m.message_type)) this.realtimeFailed(ws, m.error);
        }
    }
  },

  realtimeFailed(ws, reason) {
    if (ws && ws !== this.ws) return;
    console.warn("Realtime transcription unavailable:", reason);
    this.live = false;
    this.realtimeDisabled = true;
    try { this.ws?.close(); } catch {}
    this.ws = null;
    hooks.warn("Live captions are unavailable, so each answer will be transcribed when it ends.");
    this.render();
  },

  send(pcm, commit = false) {
    this.ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: toBase64(pcm), commit, sample_rate: 16000 }));
  },

  onChunk({ pcm, rms }) {
    if (!this.listening) return;
    this.pcm.push(pcm);
    this.vad.push(rms);
    if (this.live && this.ws?.readyState === 1) this.send(pcm);
    else if (!this.realtimeDisabled) this.pending.push(pcm);
  },

  // Once a pause is long enough, ask the end-of-turn model whether they've finished. One
  // answer per pause: if they start talking again, the next pause gets a fresh one.
  guessTurn(silent, text) {
    if (!smartTurn.ready || !smartTurn.enabled || !this.vad.heard || this.predicting || silent < TURN_CHECK_MS) return;
    const at = this.vad.lastVoice;
    if (this.turnGuess?.at === at) return;
    this.predicting = true;
    smartTurn.predict(this.pcm)
      .then((r) => {
        if (!this.listening || this.vad.lastVoice !== at) return;
        this.turnGuess = { ...r, at };
        hooks.onTurnGuess({ ...r, text, wait: endOfTurnWait(text, this.live, r.probability), silentMs: Math.round(this.vad.silentFor()) });
        this.checkEnd();
      })
      .catch((e) => console.warn("smart-turn:", e.message))
      .finally(() => { this.predicting = false; });
  },

  checkEnd() {
    if (!this.listening) return;
    const text = this.currentText();
    const silent = this.vad.heard ? this.vad.silentFor() : 0;
    this.guessTurn(silent, text);
    const guess = this.turnGuess?.at === this.vad.lastVoice ? this.turnGuess.probability : null;
    // Without live captions we can't tell from the words whether the sentence sounds finished.
    const wait = endOfTurnWait(text, this.live, guess);
    const looksDone = wait === FAST_END_MS || wait === QUICK_END_MS;
    if (this.live && text.trim() && looksDone && silent >= PAUSE_MS) {
      if (this.paused !== text) { this.paused = text; hooks.onPause(text); }
    } else if (this.paused && silent < PAUSE_MS) {
      this.paused = null; hooks.onResume();
    }
    const vadEnd = this.vad.heard && this.vad.silentFor() >= wait;
    // Backup for noisy rooms where the level never drops: no new words for a while.
    const textEnd = this.live && text.trim() && performance.now() - this.lastTextAt >= Math.max(wait, hooks.silenceMs()) + 2500;
    const tooLong = performance.now() - this.startedAt > 5 * 60_000;
    // Nothing said yet. With live captions, noise without words (a cough, typing) still counts as silence.
    const quiet = !this.vad.heard || (this.live && this.vad.silentFor() > 1500);
    if (quiet && !text.trim() && performance.now() - this.startedAt >= hooks.noSpeechMs()) {
      this.startedAt = performance.now(); // fire once per wait
      return hooks.onNoSpeech((hooks.noSpeechMs() / 1000) | 0);
    }
    if (vadEnd || textEnd || tooLong) hooks.onAutoEnd();
  },

  render() {
    hooks.onLive({
      final: this.committed.join(" "),
      interim: this.partial,
      note: this.listening && !this.live && this.realtimeDisabled ? "Recording your answer… it's transcribed when you finish." : "",
    });
  },

  async finish() {
    if (!this.listening) return "";
    this.listening = false;
    clearInterval(this.ticker);
    audioGraph.onChunk = null;
    hooks.onLevel(0);

    let text = "";
    if (this.live && this.ws?.readyState === 1) {
      if (this.partial) {
        // Force-commit the last words and wait briefly for the final transcript.
        const committed = new Promise((resolve) => { this.commitWaiter = resolve; setTimeout(resolve, 700); });
        this.send(new ArrayBuffer(3200), true);
        await committed;
        this.commitWaiter = null;
      }
      text = [...this.committed, this.partial].join(" ").replace(/\s+/g, " ").trim();
    }
    this.closeSocket();

    if (!text && this.pcm.length && this.vad.heard) {
      hooks.setStatus("Transcribing…");
      text = await this.batchTranscribe();
    }
    return text;
  },

  async batchTranscribe() {
    // Send in pieces of up to 60 s (1.9 MB): hosted functions cap request bodies at 4.5 MB.
    const PIECE = 600; // chunks of 100 ms
    const texts = [];
    try {
      for (let i = 0; i < this.pcm.length; i += PIECE) {
        const part = this.pcm.slice(i, i + PIECE);
        const all = new Uint8Array(part.reduce((n, b) => n + b.byteLength, 0));
        let off = 0;
        for (const b of part) { all.set(new Uint8Array(b), off); off += b.byteLength; }
        const r = await api("/api/transcribe", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: all });
        const data = await r.json();
        if (!r.ok) throw new Error(data.error);
        if (data.text) texts.push(data.text);
      }
      return texts.join(" ");
    } catch (e) {
      hooks.warn(`Transcription failed: ${e.message}. Type the answer below.`);
      return "";
    }
  },

  closeSocket() {
    const ws = this.ws;
    this.ws = null;
    this.live = false;
    try { ws?.close(); } catch {}
  },

  stop() {
    this.listening = false;
    clearInterval(this.ticker);
    audioGraph.onChunk = null;
    hooks.onLevel(0);
    this.closeSocket();
  },
};

// ======================================================= browser STT (Web Speech API)

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export const browserStt = {
  available: Boolean(SR),
  listening: false,
  broken: false,
  rec: null,
  finalText: "",
  interim: "",
  timer: null,

  start() {
    this.listening = true;
    clearTimeout(this.timer);
    clearTimeout(this.quietTimer);
    const wait = hooks.noSpeechMs();
    this.quietTimer = setTimeout(() => { if (this.listening && !this.text()) hooks.onNoSpeech((wait / 1000) | 0); }, wait);
    this.finalText = "";
    this.interim = "";
    this.render();
    if (!SR || this.broken) return;
    this.rec = new SR();
    this.rec.lang = "en-US";
    this.rec.continuous = true;
    this.rec.interimResults = true;
    this.rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.finalText += r[0].transcript.trim() + " ";
        else interim += r[0].transcript;
      }
      this.interim = interim;
      this.render();
      clearTimeout(this.timer);
      clearTimeout(this.pauseTimer);
      clearTimeout(this.quietTimer);
      if (this.paused) { this.paused = null; hooks.onResume(); }
      this.lastResultAt = performance.now();
      const wait = Math.max(1200, endOfTurnMs(this.text()));
      this.timer = setTimeout(() => { if (this.listening && this.text()) hooks.onAutoEnd(); }, wait);
      if (wait <= 1200) this.pauseTimer = setTimeout(() => { if (this.listening && this.text()) { this.paused = this.text(); hooks.onPause(this.paused); } }, 400);
    };
    this.rec.onerror = (e) => {
      if (["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(e.error)) {
        this.broken = true;
        hooks.warn("Browser speech recognition isn't working here. Type the answer below.");
      }
    };
    // Chrome stops recognition after silences or ~60s: restart while still listening.
    this.rec.onend = () => { if (this.listening && !this.broken) try { this.rec.start(); } catch {} };
    try { this.rec.start(); } catch {}
  },

  text() { return (this.finalText + " " + this.interim).replace(/\s+/g, " ").trim(); },
  currentText() { return this.text(); },
  speechEndedAt() { return this.lastResultAt || 0; },
  render() { hooks.onLive({ final: this.finalText, interim: this.interim, note: "" }); },

  async finish() { const t = this.text(); this.stop(); return t; },

  stop() {
    this.listening = false;
    clearTimeout(this.timer);
    clearTimeout(this.pauseTimer);
    clearTimeout(this.quietTimer);
    this.paused = null;
    if (this.rec) { this.rec.onend = null; try { this.rec.stop(); } catch {} this.rec = null; }
  },
};
