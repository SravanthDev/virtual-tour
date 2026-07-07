# Voice-Activated 360° Virtual Property Tour

A voice-guided virtual tour of a 1-bedroom flat. Walk through four 360° panorama scenes, talk to an AI tour guide by voice, and hear natural spoken replies — including seamless Hindi/English code-switching.

## How it works

```
Browser (Chrome/Edge)                     Node.js + Express
┌────────────────────────┐               ┌──────────────────────────────┐
│ Pannellum 360° viewer  │               │ POST /api/tour-agent         │
│ Web Speech API (STT)   │ ── text ────▶ │  1. Gemini (function calling)│
│ HTML5 Audio playback   │ ◀─ JSON ───── │     └─ fallback: Groq Llama  │
└────────────────────────┘               │  2. Sarvam AI TTS (bulbul:v3)│
                                         └──────────────────────────────┘
```

- **Frontend**: vanilla JS + [Pannellum](https://pannellum.org/) panorama viewer; the browser's built-in `SpeechRecognition` captures your voice.
- **Intent parsing & Q&A**: Google Gemini with function calling — "take me to the kitchen" triggers a `Maps_to_room` tool call that switches the 360° scene. Automatically falls back to Groq (Llama 3.3 70B) if Gemini is over quota or overloaded.
- **Voice replies**: Sarvam AI text-to-speech (`bulbul:v3`), returned as base64 WAV and played in the browser.
- **Property knowledge**: an in-memory object in `server.js` — no database.

## Run locally

Requires Node 18+.

```bash
npm install
cp .env.example .env   # then fill in your API keys
node server.js
```

Open http://localhost:3000 in **Chrome or Edge** (the Web Speech API isn't available in Firefox/Safari), allow microphone access, and tap the gold mic button. Try:

- "Take me to the kitchen"
- "What appliances does the kitchen have?"
- "Is ghar me kitne bedroom hai?"

## Deploy (Render)

1. Create a Web Service from this repo: build command `npm install`, start command `node server.js`.
2. Add environment variables from `.env.example` in the dashboard (do **not** set `PORT` — Render injects it).
3. Deploy. The mic requires HTTPS, which Render provides out of the box.

Note: there is no auth on the API endpoint — anyone with the URL consumes your Gemini/Groq/Sarvam quota.

## Project layout

```
server.js          Express server, property knowledge base, Gemini/Groq agents, Sarvam TTS
public/index.html  Fullscreen viewer + voice dashboard UI
public/app.js      Pannellum scenes, speech capture, audio playback
public/*.jpg       Equirectangular 360° panoramas (one per room)
```
