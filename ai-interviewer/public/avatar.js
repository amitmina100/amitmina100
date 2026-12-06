// Real-time video avatar (HeyGen LiveAvatar, LITE mode).
//
// Our pipeline stays the same: Scribe hears the candidate, the LLM writes the reply and
// ElevenLabs voices it. Instead of playing that voice here, we send it (24 kHz PCM) to
// LiveAvatar over the session WebSocket; the avatar lip-syncs it and streams video + audio
// into a LiveKit room that this page joins as a viewer.
//
// avatarTts has the same interface as the other TTS engines, so barge-in, fillers and
// "what was actually said" tracking work unchanged. agent.interrupt stops the avatar.

import { api } from "./api.js";
import { hooks, makeQueueTts, withTtsSlot, fetchTts } from "./voice.js";
// (deferred() is used for per-utterance started/ended promises)

const LIVEKIT_SDK = "https://cdn.jsdelivr.net/npm/livekit-client@2/+esm";
const BYTES_PER_SEC = 24000 * 2; // 24 kHz, 16-bit mono
const CHUNK = BYTES_PER_SEC;     // ~1 s per agent.speak, as LiveAvatar recommends

function b64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const uuid = () => crypto.randomUUID();
function deferred() { let resolve; const p = new Promise((r) => (resolve = r)); p.resolve = resolve; return p; }

export const avatar = {
  active: false,
  session: null,
  room: null,
  ws: null,
  ready: null,
  keepAlive: null,
  utter: null,          // the utterance currently being sent
  utters: new Map(),    // event_id -> utterance
  onLost: () => {},     // the avatar dropped mid-interview
  onAudioTrack: () => {}, // (MediaStreamTrack) so the recording includes the avatar's voice

  async start({ avatarId, sandbox, videoEl }) {
    const r = await api("/api/avatar-session", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ avatarId, sandbox }),
    });
    const s = await r.json();
    if (!r.ok) throw new Error(s.error || `avatar session failed (${r.status})`);
    this.session = s;
    try {
      await Promise.all([this.connectRoom(s, videoEl), this.connectSocket(s)]);
    } catch (e) {
      this.stop();
      throw e;
    }
    this.active = true;
    return s;
  },

  async connectRoom(s, videoEl) {
    const { Room, RoomEvent, Track } = await import(LIVEKIT_SDK);
    const room = new Room({ adaptiveStream: true });
    this.room = room;
    const gotVideo = deferred();
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Video) { track.attach(videoEl); gotVideo.resolve(); }
      if (track.kind === Track.Kind.Audio) {
        const el = track.attach();
        el.style.display = "none";
        document.body.appendChild(el);
        this.onAudioTrack(track.mediaStreamTrack);
      }
    });
    room.on(RoomEvent.Disconnected, () => { if (this.active) this.lost("The avatar's video connection closed."); });
    await room.connect(s.livekitUrl, s.livekitToken);
    // Wait (briefly) for the avatar to appear so the interview doesn't start on a blank tile.
    await Promise.race([gotVideo, new Promise((r) => setTimeout(r, 8000))]);
  },

  connectSocket(s) {
    if (!s.wsUrl) throw new Error("LiveAvatar didn't return a WebSocket URL for this session.");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The avatar didn't connect in time.")), 15000);
      this.ready = { resolve: () => { clearTimeout(timer); resolve(); } };
      const ws = new WebSocket(s.wsUrl);
      this.ws = ws;
      ws.onmessage = (e) => { try { this.onEvent(JSON.parse(e.data)); } catch { /* ignore */ } };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("Couldn't connect to the avatar.")); };
      ws.onclose = () => { if (this.active && this.ws === ws) this.lost("The avatar's connection closed."); };
      this.keepAlive = setInterval(() => this.send({ type: "session.keep_alive" }), 60_000);
    });
  },

  onEvent(m) {
    const u = m.source_event_id && this.utters.get(m.source_event_id);
    switch (m.type) {
      case "session.state_updated":
        if (m.state === "connected") this.ready.resolve();
        if (m.state === "disconnected" && this.active) this.lost("The avatar session ended.");
        break;
      case "agent.speak_started":
        if (u && !u.t0) { u.t0 = performance.now(); u.shift = u.t0 - u.firstSend; u.started.resolve(); }
        break;
      case "agent.speak_ended":
      case "agent.speak_interrupted":
        if (u) { u.started.resolve(); u.ended.resolve(); this.utters.delete(u.id); }
        break;
      case "error":
        console.warn("LiveAvatar:", m.error);
        if (u) { u.started.resolve(); u.ended.resolve(); }
        hooks.warn(`Avatar: ${m.error?.message || m.error?.type || "error"}`);
        break;
      case "warning":
        console.warn("LiveAvatar warning:", m.warning);
        break;
    }
  },

  send(obj) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj)); },

  // Append PCM audio to the current utterance (opens one if needed).
  // Returns the expected start/end time of this audio (performance.now based, before shift).
  append(bytes) {
    if (!this.utter) {
      const u = { id: uuid(), firstSend: performance.now(), expEnd: performance.now(), t0: 0, shift: 0, started: deferred(), ended: deferred() };
      this.utters.set(u.id, u);
      this.utter = u;
    }
    const u = this.utter;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const ev = { type: "agent.speak", audio: b64(bytes.subarray(i, i + CHUNK)) };
      if (u.sentAny !== true) ev.event_id = u.id;
      u.sentAny = true;
      this.send(ev);
    }
    const expStart = Math.max(u.expEnd, performance.now());
    u.expEnd = expStart + (bytes.length / BYTES_PER_SEC) * 1000;
    return { u, expStart, expEnd: u.expEnd };
  },

  // Seal the current utterance; resolves when the avatar has finished saying it.
  speakEnd() {
    const u = this.utter;
    this.utter = null;
    if (!u) return Promise.resolve();
    this.send({ type: "agent.speak_end" });
    // Safety net in case speak_ended never arrives.
    const timeout = new Promise((r) => setTimeout(r, Math.max(0, u.expEnd - performance.now()) + 4000));
    return Promise.race([u.ended, timeout]);
  },

  interrupt() {
    for (const u of this.utters.values()) { u.started.resolve(); u.ended.resolve(); }
    this.utters.clear();
    this.utter = null;
    this.send({ type: "agent.interrupt" });
  },

  listen(on) { this.send({ type: on ? "agent.start_listening" : "agent.stop_listening" }); },

  lost(reason) {
    if (!this.active) return;
    console.warn(reason);
    const s = this.session;
    this.stop();
    this.onLost(reason, s);
  },

  stop() {
    const s = this.session;
    this.active = false;
    clearInterval(this.keepAlive);
    for (const u of this.utters.values()) { u.started.resolve(); u.ended.resolve(); }
    this.utters.clear();
    this.utter = null;
    const ws = this.ws; this.ws = null;
    try { ws?.close(); } catch {}
    const room = this.room; this.room = null;
    room?.disconnect().catch?.(() => {});
    this.session = null;
    if (s?.sessionId) api("/api/avatar-stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: s.sessionId }), keepalive: true }).catch(() => {});
  },
};

// ---------------------------------------------------------------- TTS engine

const sleepUntil = (t) => new Promise((r) => setTimeout(r, Math.max(0, t - performance.now())));

let sendChain = Promise.resolve(); // audio goes to the avatar strictly in order
let chainGen = 0;
let fillerSealed = Promise.resolve(); // a filler is its own utterance, sealed before the reply starts

export const avatarTts = makeQueueTts({
  begin() { chainGen++; sendChain = Promise.resolve(); },
  prepare(text, previousText, queue) {
    const gen = chainGen;
    const gate = queue.gate; // a prepared (speculative) reply isn't sent to the avatar until released
    const body = { text, previousText, voiceId: hooks.voice(), speed: hooks.rate(), format: "pcm_24000" };
    const audio = withTtsSlot(() => fetchTts(body)).then((b) => b.arrayBuffer()).catch((e) => e);
    const item = { text };
    // Send to the avatar as soon as this sentence's audio (and all earlier ones) are ready,
    // so there are no gaps between sentences.
    item.sent = sendChain = sendChain.then(async () => {
      const buf = await audio;
      await gate;
      await queue.gate;
      await fillerSealed;
      if (gen !== chainGen || !avatar.active) return null;
      if (!(buf instanceof ArrayBuffer)) { hooks.warn(`ElevenLabs voice error: ${buf.message}`); return null; }
      return avatar.append(new Uint8Array(buf));
    });
    return item;
  },
  // A sentence counts as spoken once the avatar has started its utterance.
  async ready(item) {
    const slot = await item.sent;
    if (slot) await Promise.race([slot.u.started, sleepUntil(slot.expEnd + 5000)]);
    return slot;
  },
  // Resolves when this sentence has (by our estimate) finished playing on the avatar.
  async play(item, slot) {
    if (!slot) return;
    await Promise.race([slot.u.started, sleepUntil(slot.expEnd + 5000)]);
    await sleepUntil(slot.expEnd + slot.u.shift);
  },
  end() {
    const gen = chainGen;
    this.endP = sendChain.then(() => (gen === chainGen ? avatar.speakEnd() : null));
  },
  drain() { return this.endP; },
  playFiller(blob) {
    let sealed;
    const played = new Promise((resolve) => {
      sealed = blob.arrayBuffer().then((buf) => {
        if (!avatar.active) return resolve();
        avatar.append(new Uint8Array(buf));
        avatar.speakEnd().then(resolve);
      });
    });
    fillerSealed = sealed.catch(() => {});
    return played;
  },
  stop() { chainGen++; sendChain = Promise.resolve(); this.endP = null; avatar.interrupt(); },
});
