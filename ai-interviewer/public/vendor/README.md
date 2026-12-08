# Vendored third-party files

Served as static files so end-of-turn detection works without a CDN.

| Path | What | Version | Licence |
|---|---|---|---|
| `ort/` | ONNX Runtime Web, WebAssembly build only (`ort.wasm.min.mjs`, `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm`), from the `onnxruntime-web` npm package | 1.31.1 | MIT, Copyright (c) Microsoft Corporation |
| `smart-turn/smart-turn-v3.2-cpu.onnx` | Smart Turn v3.2 end-of-turn model, as bundled in the `pipecat-ai` Python package (`pipecat/audio/turn/smart_turn/data/`) | pipecat-ai 1.18.0 | BSD-2-Clause, Copyright (c) 2024–2026 Daily (`smart-turn/LICENSE`) |

`public/smart-turn.js` ports Pipecat's Whisper log-mel feature code
(`pipecat/audio/turn/smart_turn/_whisper_features.py`, BSD-2-Clause, with portions
derived from Hugging Face Transformers, Apache-2.0). It was checked against that code:
features match to about 1e-5 and the model's probabilities match.
