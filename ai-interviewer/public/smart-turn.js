// End-of-turn detection with Smart Turn v3 (pipecat-ai/smart-turn, BSD-2-Clause), run in the
// browser with ONNX Runtime Web. It listens to the last 8 s of the candidate's audio, the way
// it sounds (intonation, rhythm), not just the words, and says whether they've finished.
//
// Feature extraction is a port of Pipecat's numpy implementation of the Whisper log-mel
// features (pipecat/audio/turn/smart_turn/_whisper_features.py), so the model sees exactly
// what it was trained on: 16 kHz audio, 400-sample FFT, hop 160, 80 Slaney mel bands,
// 8 s window (800 frames).

const SR = 16000;
const N_FFT = 400;
const HOP = 160;
const N_MELS = 80;
const N_SAMPLES = SR * 8;
const N_FRAMES = 800;
const N_BINS = N_FFT / 2 + 1;

// ---------- constants
const HANN = (() => { const w = new Float64Array(N_FFT); for (let n = 0; n < N_FFT; n++) w[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT); return w; })();

const hzToMel = (f) => (f >= 1000 ? 15 + Math.log(f / 1000) * (27 / Math.log(6.4)) : (3 * f) / 200);
const melToHz = (m) => (m >= 15 ? 1000 * Math.exp((Math.log(6.4) / 27) * (m - 15)) : (200 * m) / 3);

// Slaney-normalised triangular filters, stored sparsely: for each mel band, the first FFT bin
// it covers and its weights.
const MEL = (() => {
  const melMin = hzToMel(0), melMax = hzToMel(SR / 2);
  const filterFreqs = new Float64Array(N_MELS + 2);
  for (let i = 0; i < N_MELS + 2; i++) filterFreqs[i] = melToHz(melMin + ((melMax - melMin) * i) / (N_MELS + 1));
  const fftFreqs = new Float64Array(N_BINS);
  for (let k = 0; k < N_BINS; k++) fftFreqs[k] = ((SR / 2) * k) / (N_BINS - 1);
  const bands = [];
  for (let m = 0; m < N_MELS; m++) {
    const lo = filterFreqs[m], mid = filterFreqs[m + 1], hi = filterFreqs[m + 2];
    const enorm = 2 / (hi - lo);
    const w = new Float64Array(N_BINS);
    let first = -1, last = -1;
    for (let k = 0; k < N_BINS; k++) {
      const down = (fftFreqs[k] - lo) / (mid - lo);  // == -slopes/diff for the rising edge
      const up = (hi - fftFreqs[k]) / (hi - mid);
      const v = Math.max(0, Math.min(down, up)) * enorm;
      w[k] = v;
      if (v > 0) { if (first === -1) first = k; last = k; }
    }
    bands.push(first === -1 ? { first: 0, w: new Float64Array(0) } : { first, w: w.slice(first, last + 1) });
  }
  return bands;
})();

// ---------- FFT for N = 400 (= 2^4 · 5^2): mixed-radix Cooley-Tukey, decimation in time.
const TW_RE = new Float64Array(N_FFT), TW_IM = new Float64Array(N_FFT);
for (let k = 0; k < N_FFT; k++) { TW_RE[k] = Math.cos((-2 * Math.PI * k) / N_FFT); TW_IM[k] = Math.sin((-2 * Math.PI * k) / N_FFT); }
const FACTORS = [2, 2, 2, 2, 5, 5];

// In: re/im of length n, taken with `stride` from `off`. Out: written to outRe/outIm at [o, o+n).
function fft(inRe, inIm, off, stride, n, outRe, outIm, o, depth) {
  if (n === 1) { outRe[o] = inRe[off]; outIm[o] = inIm[off]; return; }
  const p = FACTORS[depth];
  const m = n / p;
  // Sub-transforms of each decimated sequence, laid out one after another.
  for (let r = 0; r < p; r++) fft(inRe, inIm, off + r * stride, stride * p, m, outRe, outIm, o + r * m, depth + 1);
  // Combine: X[k + q·m] = Σ_r W_n^{r(k + q·m)} · Y_r[k]
  const tw = N_FFT / n; // twiddle index step for this size
  const tRe = new Float64Array(p), tIm = new Float64Array(p);
  for (let k = 0; k < m; k++) {
    for (let r = 0; r < p; r++) { tRe[r] = outRe[o + r * m + k]; tIm[r] = outIm[o + r * m + k]; }
    for (let q = 0; q < p; q++) {
      const kk = k + q * m;
      let sRe = 0, sIm = 0;
      for (let r = 0; r < p; r++) {
        const idx = ((r * kk) % n) * tw;
        const wr = TW_RE[idx], wi = TW_IM[idx];
        sRe += tRe[r] * wr - tIm[r] * wi;
        sIm += tRe[r] * wi + tIm[r] * wr;
      }
      outRe[o + kk] = sRe; outIm[o + kk] = sIm;
    }
  }
}

// ---------- features: Float32Array(128000) of audio in [-1, 1] -> Float32Array(80 * 800)
export function logMel(audio) {
  const n = N_SAMPLES;
  // zero-mean, unit-variance normalisation of the whole 8 s window (as WhisperFeatureExtractor)
  let mean = 0;
  for (let i = 0; i < n; i++) mean += audio[i];
  mean /= n;
  let v = 0;
  for (let i = 0; i < n; i++) { const d = audio[i] - mean; v += d * d; }
  const scale = 1 / Math.sqrt(v / n + 1e-7);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.fround((audio[i] - mean) * scale);
  // reflect padding by N_FFT/2 on both sides (numpy "reflect": edge sample not repeated)
  const pad = N_FFT / 2;
  const padded = new Float64Array(n + 2 * pad);
  padded.set(x, pad);
  for (let i = 0; i < pad; i++) { padded[pad - 1 - i] = x[i + 1]; padded[pad + n + i] = x[n - 2 - i]; }

  const out = new Float32Array(N_MELS * N_FRAMES);
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const fRe = new Float64Array(N_FFT), fIm = new Float64Array(N_FFT);
  const power = new Float64Array(N_BINS);
  let maxLog = -Infinity;
  for (let t = 0; t < N_FRAMES; t++) {
    const start = t * HOP;
    for (let i = 0; i < N_FFT; i++) { re[i] = padded[start + i] * HANN[i]; im[i] = 0; }
    fft(re, im, 0, 1, N_FFT, fRe, fIm, 0, 0);
    for (let k = 0; k < N_BINS; k++) power[k] = fRe[k] * fRe[k] + fIm[k] * fIm[k];
    for (let m = 0; m < N_MELS; m++) {
      const { first, w } = MEL[m];
      let s = 0;
      for (let j = 0; j < w.length; j++) s += w[j] * power[first + j];
      const l = Math.log10(Math.max(1e-10, s));
      out[m * N_FRAMES + t] = l;
      if (l > maxLog) maxLog = l;
    }
  }
  const floor = maxLog - 8;
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], floor) + 4) / 4;
  return out;
}

// The last 8 s of 16-bit PCM chunks, zero-padded at the start when shorter, as floats.
export function lastEightSeconds(chunks) {
  const audio = new Float32Array(N_SAMPLES);
  let w = N_SAMPLES;
  for (let c = chunks.length - 1; c >= 0 && w > 0; c--) {
    const s = chunks[c] instanceof Int16Array ? chunks[c] : new Int16Array(chunks[c]);
    for (let i = s.length - 1; i >= 0 && w > 0; i--) audio[--w] = s[i] / 32768;
  }
  return audio;
}

// ---------- model
let session = null, loading = null, ort = null;
export const smartTurn = {
  ready: false,
  enabled: true,
  worker: true,
  error: "",
  // Load in the background; resolves to true when the model can be used.
  load(base = "/vendor") {
    if (loading) return loading;
    loading = (async () => {
      try {
        ort = await import(`${base}/ort/ort.wasm.min.mjs`);
        ort.env.wasm.wasmPaths = `${base}/ort/`;
        ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which this page doesn't have
        ort.env.wasm.proxy = this.worker; // run the model in a Web Worker so the page never stalls
        session = await ort.InferenceSession.create(`${base}/smart-turn/smart-turn-v3.2-cpu.onnx`, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
        // Warm up once so the first real call is fast.
        await this.predictAudio(new Float32Array(N_SAMPLES));
        this.ready = true;
      } catch (e) {
        this.error = String(e.message || e);
        console.warn("smart-turn unavailable, using timing rules only:", this.error);
      }
      return this.ready;
    })();
    return loading;
  },

  // -> { probability, complete, ms }
  async predictAudio(audio) {
    const t0 = performance.now();
    const feats = logMel(audio);
    const t1 = performance.now();
    const out = await session.run({ input_features: new ort.Tensor("float32", feats, [1, N_MELS, N_FRAMES]) });
    const probability = Number(out[Object.keys(out)[0]].data[0]);
    const t2 = performance.now();
    return { probability, complete: probability > 0.5, ms: Math.round(t2 - t0), featuresMs: Math.round(t1 - t0), modelMs: Math.round(t2 - t1) };
  },

  predict(chunks) { return this.predictAudio(lastEightSeconds(chunks)); },
};
