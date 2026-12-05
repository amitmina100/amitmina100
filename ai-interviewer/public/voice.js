// Voice engines for the interviewer.
//
// Text-to-speech (interviewer voice), same interface for both engines:
//   begin() / feed(textChunk) / end() for streamed text, say(text), finished(), cancel()
//   elevenTts: ElevenLabs Flash, fetched sentence by sentence, played in order.
//   browserTts: the browser's speechSynthesis (fallback).
//
// Speech-to-text (candidate), same interface for both engines:
//   start(), finish() -> Promise<string>, stop(), listening
//   elevenStt: ElevenLabs Scribe realtime over WebSocket (live captions). The answer's
//              audio is also kept locally, so if the WebSocket fails the answer is sent
//              to Scribe's batch endpoint instead.
//   browserStt: Web Speech API (fallback, Chrome/Edge only).

import { api } from "./api.js";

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
  silenceMs: () => 2500,
};

const SENTENCE = /^([\s\S]*?[.!?])(\s+)/;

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
      this.worklet.port.onmessage = (e) => this.onChunk?.(e.data);
    }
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

function makeQueueTts(speakOne) {
  return {
    buffer: "",
    queue: [],
    playing: false,
    streamDone: true,
    waiters: [],
    gen: 0,
    spoken: "",

    begin() { this.buffer = ""; this.streamDone = false; this.spoken = ""; },
    feed(text) {
      this.buffer += text;
      let m;
      while ((m = this.buffer.match(SENTENCE))) {
        this.enqueue(m[1]);
        this.buffer = this.buffer.slice(m[0].length);
      }
    },
    end() { this.enqueue(this.buffer); this.buffer = ""; this.streamDone = true; this.check(); },
    say(text) { this.begin(); this.feed(text + " "); this.end(); return this.finished(); },

    enqueue(text) {
      text = text.trim();
      if (!text) return;
      const previous = this.spoken;
      this.spoken += (this.spoken ? " " : "") + text;
      // Start fetching right away so audio for later sentences is ready when needed.
      this.queue.push(speakOne.prepare(text, previous));
      this.pump();
    },

    async pump() {
      if (this.playing) return;
      this.playing = true;
      const gen = this.gen;
      while (this.queue.length && gen === this.gen) {
        const item = this.queue.shift();
        hooks.setOrb("speaking");
        await speakOne.play(item);
      }
      if (gen === this.gen) { this.playing = false; this.check(); }
    },

    finished() { return new Promise((resolve) => { this.waiters.push(resolve); this.check(); }); },
    check() {
      if (this.streamDone && !this.playing && !this.queue.length) {
        const w = this.waiters; this.waiters = [];
        w.forEach((r) => r());
      }
    },
    cancel() {
      this.gen++;
      this.queue = [];
      this.buffer = "";
      this.playing = false;
      this.streamDone = true;
      speakOne.stop();
      this.check();
    },
  };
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

async function withTtsSlot(fn) {
  if (ttsInFlight >= TTS_CONCURRENCY) await new Promise((r) => ttsWaiting.push(r));
  ttsInFlight++;
  try {
    return await fn();
  } finally {
    ttsInFlight--;
    ttsWaiting.shift()?.();
  }
}

async function fetchTts(body) {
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

export const elevenTts = makeQueueTts({
  prepare(text, previousText) {
    const body = { text, previousText, voiceId: hooks.voice(), speed: hooks.rate() };
    const audio = withTtsSlot(() => fetchTts(body)).catch((e) => e);
    return { text, audio };
  },
  async play(item) {
    const result = await item.audio;
    if (result instanceof Blob) return playBlob(result);
    // ElevenLabs failed for this sentence: say it with the browser voice so the interview continues.
    hooks.warn(`ElevenLabs voice error: ${result.message}. Using the browser voice for now.`);
    return browserSpeak(item.text);
  },
  stop() { stopCurrentAudio?.(); },
});

// ======================================================= end-of-answer detection (local VAD)
// Shared by ElevenLabs STT: the answer ends after `silenceMs` of quiet once speech was heard.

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

  start() {
    this.listening = true;
    this.committed = [];
    this.partial = "";
    this.pcm = [];
    this.pending = [];
    this.live = false;
    this.startedAt = this.lastTextAt = performance.now();
    this.vad.reset();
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
        vad_silence_threshold_secs: "0.8",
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

  checkEnd() {
    if (!this.listening) return;
    const silence = hooks.silenceMs();
    const hasText = this.committed.length || this.partial;
    const vadEnd = this.vad.heard && this.vad.silentFor() >= silence;
    // Backup for noisy rooms where the level never drops: no new words for a while.
    const textEnd = this.live && hasText && performance.now() - this.lastTextAt >= silence + 2500;
    const tooLong = performance.now() - this.startedAt > 5 * 60_000;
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
        const committed = new Promise((resolve) => { this.commitWaiter = resolve; setTimeout(resolve, 1500); });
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
      this.timer = setTimeout(() => { if (this.listening && this.text()) hooks.onAutoEnd(); }, hooks.silenceMs());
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
  render() { hooks.onLive({ final: this.finalText, interim: this.interim, note: "" }); },

  async finish() { const t = this.text(); this.stop(); return t; },

  stop() {
    this.listening = false;
    clearTimeout(this.timer);
    if (this.rec) { this.rec.onend = null; try { this.rec.stop(); } catch {} this.rec = null; }
  },
};
