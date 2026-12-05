# AI Video Interviewer

An adaptive voice and video interviewer. Paste a candidate's **Veblen profile**, and it:

1. **Designs the interview**: picks 3–5 focus areas with 1–4 rubrics, plus 6–8 spoken questions that *verify* the profile's claims rather than assume them.
2. **Runs a live voice interview**: speaks the questions, listens, and after each answer decides whether to **follow up**, **move on**, **clarify** or **wrap up**. It tracks how much evidence it has per focus area.
3. **Writes a report**: scores each focus area with **verbatim quotes** as evidence, checks the answers against the Veblen profile, and suggests what a human interviewer should probe next.

## Run it

Requires Node 18+ and an [OpenRouter](https://openrouter.ai/keys) API key. There are no npm dependencies.

```bash
cd ai-interviewer
cp .env.example .env    # add your OPENROUTER_API_KEY
npm start
```

Open http://localhost:3000 in **Chrome or Edge**, which have built-in speech recognition. In other browsers you can type the answers.

## How it works

```
Browser                                       Node server (server.js)              OpenRouter
───────                                       ───────────────────────              ──────────
camera + mic preview, MediaRecorder
SpeechRecognition ─ answer text ─► POST /api/turn ─ streaming ───────────────────► Claude Sonnet
speechSynthesis ◄─ sentence by sentence ◄─ SSE "say" events ◄────────────────────
                                   POST /api/plan   (once, at the start) ────────► Claude Opus
                                   POST /api/report (once, at the end)   ────────► Claude Opus
```

- **Low latency:** the turn model writes `<decision>`, then `<say>`, then `<state>`. The server streams the `<say>` text, and the browser speaks each sentence as soon as it's complete. The first word is spoken about 1 second after the candidate stops.
- **End of answer:** the answer ends after a configurable pause (2.5 seconds by default). The candidate can also press **Space** or click **I'm done answering**.
- **Guardrails:** a follow-up budget per question, a time budget that forces a wrap-up, candidate speech treated as data (prompt-injection attempts get declined and flagged in the report), and no questions on protected characteristics.
- **Prompts** are all in `prompts.js`. Tune them there.

| File | Purpose |
|---|---|
| `server.js` | Static server and the API routes; proxies to OpenRouter so the key stays server-side |
| `prompts.js` | Plan, turn and report prompts |
| `public/app.js` | Interview loop, speech, camera and recording, UI |

## Known limits of this first version

- **Browser voices:** Chrome's speech recognition sends audio to Google, and the synthetic voices sound robotic. Upgrade path: streaming STT (Deepgram or AssemblyAI) and TTS (ElevenLabs or Cartesia), or move the whole media loop onto LiveKit Agents or Pipecat.
- **Local only:** the recording and transcript stay in the browser as downloads. There's no database or candidate login yet.
- **Shared screen:** the interviewer panel (coverage and transcript) is on the same screen as the candidate. A real deployment would split the candidate view from the recruiter view.

## Responsible use

Tell candidates they're speaking with an AI and get their consent to recording (the app has a consent checkbox for this). The report scores only what was said, never facial expressions, voice or accent. A human makes the hiring decision. Check local rules before using it on real candidates, such as Illinois' AI Video Interview Act, NYC Local Law 144 and the EU AI Act.
