# AI Video Interviewer

An adaptive voice and video interviewer, with ElevenLabs for the interviewer's voice and the candidate's transcription. Paste a candidate's **Veblen profile**, and it:

1. **Designs the interview**: picks 3–5 focus areas with 1–4 rubrics, plus 6–8 spoken questions that *verify* the profile's claims rather than assume them.
2. **Runs a live voice interview**: speaks the questions, listens, and after each answer decides whether to **follow up**, **move on**, **clarify** or **wrap up**. It tracks how much evidence it has per focus area.
3. **Writes a report**: scores each focus area with **verbatim quotes** as evidence, checks the answers against the Veblen profile, and suggests what a human interviewer should probe next.

## Deploy to Vercel

1. In Vercel, choose **Add New → Project** and import this GitHub repository.
2. Set **Root Directory** to `ai-interviewer`. Leave Framework Preset as **Other** and the build settings empty.
3. Add these **Environment Variables**:

   | Name | Value |
   |---|---|
   | `OPENROUTER_API_KEY` | your OpenRouter key |
   | `ELEVENLABS_API_KEY` | your ElevenLabs key |
   | `EXA_API_KEY` | optional: your Exa key, for market insights (see "Listening agents") |
   | `APP_PASSWORD` + `REQUIRE_APP_PASSWORD=true` | optional access password. Off by default: without it, anyone with the link can use the app and spend your API credit |

4. Click **Deploy**. If the password is on, the site asks for it once per browser.

Vercel deploys the repository's production branch (usually `main`). To deploy another branch, merge it first or change **Settings → Git → Production Branch**.

What runs where: `public/` is served as static files, and `api/[route].js` is a single serverless function that serves every `/api/...` route (the Hobby plan allows at most 12 functions, so don't add one file per route). Both use the shared code in `lib/`. `vercel.json` sets the function timeout and allows camera and mic access.

## Run it locally

Requires Node 20+, an [OpenRouter](https://openrouter.ai/keys) key and an [ElevenLabs](https://elevenlabs.io/app/settings/api-keys) key. There are no npm dependencies.

```bash
cd ai-interviewer
npm start
```

Open http://localhost:3000 and paste both keys into the **API keys** panel. They're saved to `.env` on your computer and never sent to the browser. You can also copy `.env.example` to `.env` and fill it in.

- **ElevenLabs key:** needs *Text to Speech* and *Speech to Text* access. If you leave it out, the app falls back to browser voices (Chrome or Edge only).
- **Voice:** pick one of the premade voices on the plan screen, or paste any voice ID from your ElevenLabs library.

## How it works

```
Browser                                    API (lib/core.js)                       Services
───────                                    ───────────────────────                 ────────
mic ─► PCM worklet (16 kHz) ─── WebSocket (single-use token) ────────────────────► ElevenLabs Scribe realtime
        live captions ◄──────── partial / committed transcripts ◄──────────────────
        answer text ─────────► POST /api/turn ── streaming ───────────────────────► Claude Sonnet (OpenRouter)
        ◄── SSE "say" text, sentence by sentence ◄────────────────────────────────
        each sentence ───────► POST /api/tts ─────────────────────────────────────► ElevenLabs Flash TTS
<audio> ◄── MP3 ◄──────────────────────────────────────────────────────────────────
                               POST /api/plan, /api/report (once each) ───────────► Claude Opus (OpenRouter)
```

- **Low latency:** the turn model writes `<decision>`, then `<say>`, then `<state>`. The `<say>` text streams to the browser, and each complete sentence goes to ElevenLabs right away (the first audio comes back in about 0.3 seconds). The interviewer starts talking about 1.5 seconds after the candidate stops.
- **Transcription:** the browser streams mic audio straight to ElevenLabs Scribe realtime for live captions, using a single-use token, so the API key stays on the server. The answer's audio is also kept locally. If the WebSocket can't connect (for example on a strict corporate network), each answer goes to Scribe's batch endpoint when it ends instead.
- **End of answer:** at the first pause, the Smart Turn v3 end-of-turn model (`public/smart-turn.js`, ONNX Runtime Web in a worker; files in `public/vendor/`, see its README) listens to the last 8 seconds of audio and estimates whether the candidate has finished. Confident and the words agree: the answer ends after about 0.3 seconds of quiet; when the model and the words disagree, 1.2 seconds. It can be turned off on the plan screen; without it, the word-based timings below apply. A finished-sounding sentence ends after about 0.7 seconds of quiet. An answer that trails off ("…and", "um") waits longer (2 seconds by default, adjustable on the plan screen). "Let me think" waits about 7 seconds. There's a backup that ends the answer when no new words have arrived for a while, for noisy rooms. The candidate can also press **Space** or click **I'm done answering**.
- **Reply planner** (`lib/planner.js`, `public/planner.js`, on by default, switchable on the plan screen): instead of one large prompt weighing everything at once, the next move is decided in small steps while the candidate is still talking. A reader (Qwen4-35B, no reasoning) notes what the answer gives; an options step (Haiku 5.5) lists 4–5 next moves of different kinds; a chooser (Sonnet 5.5) picks one and the tone; at the pause, a final check (Haiku 5.5) runs only if the last words might change it. The interviewer then says the move with a short prompt (`speakMessages` in `lib/prompts.js`). Without a plan, it falls back to the full prompt (`turnMessages`). Models: `READER_MODEL`, `OPTIONS_MODEL`, `CHOOSER_MODEL`, `CHECK_MODEL`. Every step appears in the traces window.
- **Faster replies:** the interviewer writes its spoken words before its decision, so speech starts sooner; each sentence's audio plays as it streams in (raw 24 kHz PCM through Web Audio) rather than after it downloads; and the plan screen offers Claude Haiku 5.5 as a faster interviewer model than the default Sonnet 5.5.
- **Prepared replies:** the reply is drafted before the answer is over. After a 0.25-second pause in a finished-sounding answer, the page asks the LLM for the reply and voices its first phrase, but holds it back. If the candidate keeps talking, the draft is thrown away. If the answer really is over, the draft plays at once, usually about 1.5 seconds after the candidate stops talking. While a reply is only drafted, just its first chunk is voiced, so discarded drafts cost little ElevenLabs quota. `window.__interviewStats` in the browser console shows how many drafts were prepared, used and discarded.
- **Fast first words:** live turns ask the model for low reasoning effort (`TURN_REASONING_EFFORT`, default `low`). This skips the model's hidden thinking, which otherwise took about 3 seconds before the first word on longer interviews. The plan and the report keep full reasoning. Each turn's prompt puts the unchanging parts first (instructions, plan, transcript so far) with prompt-cache breakpoints, which cuts the cost of a turn by more than half. The first spoken chunk can end at a comma, so audio starts sooner. When the plan screen opens, the page sends a quick request to each function a live turn uses, to wake them up so the first reply doesn't wait for a cold start.
- **Interruptions:** the mic stays on while the interviewer thinks and speaks. If the candidate talks for about 0.4 seconds, the interviewer stops mid-sentence. The transcript keeps only what it actually said, marked "cut off", so the next reply can react to the interruption. If the candidate starts talking again before the interviewer has said anything, it's treated as the rest of the same answer. Interruptions that contain no words count as echo: the interviewer resumes, and after two of them interrupting switches off with a note suggesting headphones. You can turn interrupting off on the plan screen.
- **Filler sounds:** if the reply isn't ready about 0.6 seconds after the answer ends, the interviewer plays a short "Mm-hm" or "Okay". These clips are made once per voice when the interview starts. The interviewer panel shows the response time for each turn.
- **Conversational style:** the planned questions are goals, not scripts. The interviewer words each one in context and refers to what the candidate said. It keeps replies short and varies how it opens.
- **Silence:** if the candidate says nothing for about 9 seconds after a question, the interviewer reacts the way a person would. The first time, it gives them room or rephrases the question more concretely. After another, longer wait (18 seconds, which also applies after "take your time"), it moves on to a different topic. Silences show in the transcript as "(silent for Ns)". The report doesn't count pauses against the candidate.
- **Threads:** after each answer, the interviewer updates a short list of things the candidate mentioned that are worth coming back to. When it changes topic, it bridges from one of them about every second or third question ("Earlier you mentioned the fuzzer catching a use-after-free…"). The list appears in the interviewer panel.
- **Recording:** the downloadable video has the camera plus *both* voices, the candidate and the ElevenLabs interviewer.
- **Guardrails:** a follow-up budget per question, a time budget that forces a wrap-up, candidate speech treated as data (prompt-injection attempts get declined and flagged in the report), and no questions on protected characteristics.
- **Prompts** are all in `lib/prompts.js`. Tune them there.

| File | Purpose |
|---|---|
| `lib/core.js` | All API handlers (OpenRouter + ElevenLabs), access password check |
| `lib/prompts.js` | Plan, turn and report prompts |
| `api/[route].js` | The one Vercel function: dispatches `/api/<route>` to the handlers in `lib/core.js` |
| `dev-server.js` | Local runner (`npm start`): static files, the same handlers, and the in-app key settings. Not deployed to Vercel |
| `public/app.js` | Interview loop, camera and recording, UI |
| `public/voice.js` | Voice engines: ElevenLabs TTS and Scribe (with browser fallbacks), end-of-answer detection |
| `public/pcm-worklet.js` | Converts mic audio to 16 kHz PCM for Scribe |
| `public/agents.js`, `lib/agents.js` | Background listening agents and their prompts |
| `scripts/simulate.mjs` | Simulated interviews with an LLM candidate and judge, for tuning prompts |

## Listening agents

Only one agent speaks: the interviewer, with a single fast streaming call. Three more agents listen in the background and leave short notes (a "briefing") that the interviewer reads on its next turn. They never sit between the candidate finishing and the interviewer replying: the interviewer uses whatever is ready, and anything late is used next turn.

| Agent | Runs | Does |
|---|---|---|
| Memory | while the candidate talks (every ~12 new words, at most every 4 s) and after each answer | Keeps a log of concrete claims. Flags tensions with earlier answers or the profile, with a friendly way to raise them ("Earlier it sounded like you designed it on your own, and just now it sounded like a team call. How did that split work?"). Finds callbacks to earlier details. Keeps the threads list. |
| Scorer | after each answer | Evidence per focus area with quotes (the coverage panel). The interviewer no longer writes this, so its replies are shorter. |
| Market | while the interviewer is talking | Writes a web search query about the current topic (never names or personal details), searches with Exa (last two years), and turns the results into one or two insights with a lead-in question ("What we're seeing a lot is teams moving benchmarks to bare metal. Did you run into noisy results?"). Only facts from the results; each keeps its source. Needs `EXA_API_KEY`; without it, this agent is off. |

Rules the app enforces: at most 2 tensions raised per interview, never right after a silence; at most one shared market insight every 3 answers, only for the current topic, not in the last 2 minutes; at most one briefing item per turn. The side panel shows what the agents noticed. The report gets the agents' notes as hints, and still scores only from transcript quotes.

Agents use `AGENT_MODEL` (default Claude Haiku), a different model from the interviewer, so they don't share its rate limit. Typical timings: memory 1–3 s, scorer 1.5–3 s, market 2–4 s.

**Saved interviews:** every generated plan is saved in the browser with its profile, role and settings, and edits to the questions and opening are saved as you type. The first screen lists them: **Open** goes straight to the plan, ready to start.

**Watching it work:** on the plan screen, press **▶ Watch with a test candidate** (or set **Who answers** to a test candidate (strong, terse, nervous, or one that contradicts its earlier answers) and start). An AI plays the candidate from the profile and speaks in a second voice, with no camera or microphone, so you can watch a whole interview play out. **Pause test candidate** holds it before its next answer. The side panel shows each agent's live output: the memory agent's tensions and callbacks (waiting, offered to the interviewer, or raised), claims logged, the scorer's levels and quotes on the coverage bars, and the market agent's last search and insights with sources. Transcript badges mark turns where the interviewer raised a tension, used a callback or shared an insight.

To test changes: `node scripts/simulate.mjs --plan plan.json --agents --personas inconsistent,strong` (`--exa-fixture results.json` uses saved search results for the market agent).

## Video avatar (optional): HeyGen LiveAvatar

The interviewer can appear as a real-time video avatar, for example one made from your own face. This uses [LiveAvatar](https://www.liveavatar.com), HeyGen's real-time avatar platform, in LITE mode. Everything else stays the same: Scribe hears the candidate, the LLM writes the reply, and ElevenLabs voices it. The voice is sent to LiveAvatar as 24 kHz PCM over the session WebSocket. LiveAvatar lip-syncs it and streams the video and audio into a LiveKit room, which the page joins as a viewer. When the candidate interrupts, the page sends `agent.interrupt` and the avatar stops mid-sentence.

Setup:

1. Sign in at app.liveavatar.com with your HeyGen account. Avatars made in HeyGen Studio don't carry over, so create a custom LiveAvatar from a photo or a 2-minute video. Custom avatars need a paid LiveAvatar plan.
2. Copy the API key from the LiveAvatar developers page. Add it to Vercel as `LIVEAVATAR_API_KEY`, optionally with `LIVEAVATAR_AVATAR_ID`, then redeploy.
3. On the plan screen, choose **Interviewer face**. The free **Sandbox test avatar** costs no credits but its sessions end after about a minute, so it's only for checking the setup.

If the avatar can't start, or drops during the interview, the interview carries on with voice only and the orb, and shows a note. The video avatar needs the ElevenLabs voice: browser voices can't drive it. To make the avatar sound like you, clone your voice in ElevenLabs and pick it under **Interviewer voice** (paste the voice ID via "Custom voice ID…").

## Known limits of this first version

- **Echo on speakers:** interrupting relies on the browser's echo cancellation. On laptop speakers some of the interviewer's voice can leak into the mic. The interviewer recovers from these false interruptions and switches interrupting off after two, but headphones work best.
- **ElevenLabs plan limits:** the app prefetches at most 2 sentences at a time and retries when ElevenLabs answers 429 (too many requests). The free tier's character quota can run out quickly.
- **No storage:** the recording, transcript and report stay in the browser as downloads. There's no database yet.
- **No access control by default:** anyone with the link can run interviews on your API credit. An optional single shared password can be turned on (`REQUIRE_APP_PASSWORD=true` and `APP_PASSWORD`); there are no individual accounts.
- **Shared screen:** the interviewer panel (coverage and transcript) is on the same screen as the candidate. A real deployment would split the candidate view from the recruiter view.

## Responsible use

Tell candidates they're speaking with an AI and get their consent to recording (the app has a consent checkbox for this). The report scores only what was said, never facial expressions, voice or accent. A human makes the hiring decision. Check local rules before using it on real candidates, such as Illinois' AI Video Interview Act, NYC Local Law 144 and the EU AI Act.

## Interview evals

When an interview ends, the whole run (transcript, what each agent produced, and what the interviewer was given on each turn) is graded by a model from another family (`EVAL_MODEL`, default GLM-5.3, an open-weight model), together with rule-based checks for two-part questions, praise and mentions of the system, so the interviewer isn't marking its own work. The eval appears under the report: rhythm, comfort, evidence, ownership, adaptation, two-part questions, pushes after a hedge, the top issues with the turns they happened in, and a score per agent.

Runs with a test candidate are also saved to a GitHub repo when `RUNS_GITHUB_REPO` and `RUNS_GITHUB_TOKEN` are set: one folder per run with `run.json`, `eval.json` and a readable `README.md`. Real-candidate runs are never saved unless `SAVE_REAL_RUNS=true`.
