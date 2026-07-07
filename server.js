"use strict";

require("dotenv").config();

const path = require("path");
const express = require("express");
const {
  GoogleGenerativeAI,
  SchemaType,
} = require("@google/generative-ai");

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-1.5-pro";
const SARVAM_API_KEY = process.env.SARVAM_API_KEY;

if (!GEMINI_API_KEY) {
  console.warn("[WARN] GEMINI_API_KEY is not set — /api/tour-agent will fail until it is configured in .env");
}
if (!SARVAM_API_KEY) {
  console.warn("[WARN] SARVAM_API_KEY is not set — voice synthesis will fail until it is configured in .env");
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

/* ------------------------------------------------------------------ *
 *  In-memory property knowledge base
 * ------------------------------------------------------------------ */

const flatKnowledge = {
  general: {
    type: "Open-concept 1-bedroom flat with a connected den",
    finishes: "Premium finishes throughout, with hardwood floors in the living areas and designer wallpaper accents",
    layout:
      "The entry foyer with washer/dryer closet leads past the den and kitchen into a combined living and dining room; the master bedroom and Jack-and-Jill bathroom sit off the main hallway",
    highlights: [
      "Floor-to-ceiling windows with panoramic downtown city views",
      "Connected den ideal for a home office",
      "In-unit washer and dryer near the entry",
      "Seamless flow between kitchen, dining, and living zones",
    ],
  },
  living_room: {
    name: "Living Room",
    description:
      "A bright, open-concept living room with an integrated dining zone seating four under a modern glass table",
    features: [
      "Integrated dining zone with a round glass-top table and four chairs",
      "Decorative gold folding screen with a hand-painted bird-and-blossom motif",
      "Rich hardwood floors throughout",
      "Direct balcony access with sweeping city views",
      "Built-in media wall with floating shelves and a flat-screen TV",
      "Plush velvet sofas arranged around a glass coffee table on an ornate area rug",
    ],
  },
  kitchen: {
    name: "Kitchen",
    description:
      "A U-shaped chef's kitchen that opens onto the dining and living areas for easy entertaining",
    features: [
      "U-shaped layout with generous counter run",
      "Crisp white cabinetry with brushed-metal hardware",
      "Curved peninsula with an integrated stainless sink, perfect for casual seating",
      "Full suite of stainless steel appliances: French-door refrigerator, gas cooktop, wall oven, built-in microwave, and dishwasher",
      "Track pendant lighting and a built-in wine rack",
      "Tiled backsplash with quartz countertops",
    ],
  },
  bedroom: {
    name: "Master Bedroom",
    description:
      "A serene master bedroom wrapped in deep blue walls with two walls of city-view windows",
    features: [
      "Queen bed setup with artisan patchwork quilt and accent pillows",
      "Generous wardrobe space with double-door closet plus a dark-wood armoire",
      "Dual-access entry to the Jack-and-Jill bathroom",
      "Corner windows with panoramic skyline views on two sides",
      "Soft carpeting and designer wall art panel behind the bed",
    ],
  },
  bathroom: {
    name: "Bathroom",
    description:
      "A modern Jack-and-Jill bathroom finished in bold floral designer wallpaper",
    features: [
      "Jack-and-Jill layout connected to both the master bedroom and the main hallway",
      "Curved glass-enclosed soaking tub and shower combination",
      "Floating vanity with under-mount sink and stone countertop",
      "Modern low-profile fixtures including a sleek one-piece toilet",
      "Large lit vanity mirror and warm recessed lighting",
      "Heated towel bars with plush linens",
    ],
  },
};

const VALID_ROOMS = ["living_room", "kitchen", "bedroom", "bathroom"];

const ROOM_LABELS = {
  living_room: "Living Room",
  kitchen: "Kitchen",
  bedroom: "Master Bedroom",
  bathroom: "Bathroom",
};

/* ------------------------------------------------------------------ *
 *  Gemini setup: tool declaration + system instructions
 * ------------------------------------------------------------------ */

const tourGuideTools = [
  {
    functionDeclarations: [
      {
        name: "Maps_to_room",
        description:
          "Navigate the 360° virtual tour to a specific room of the flat. Call this whenever the user asks to move to, see, visit, or go to a room (e.g. 'take me to the kitchen', 'show me the bedroom', 'let's check out the bathroom').",
        parameters: {
          type: SchemaType.OBJECT,
          properties: {
            room_id: {
              type: SchemaType.STRING,
              enum: VALID_ROOMS,
              description: "The identifier of the room to navigate to.",
              format: "enum",
            },
          },
          required: ["room_id"],
        },
      },
    ],
  },
];

function buildSystemInstruction(currentRoom) {
  const currentRoomLabel = ROOM_LABELS[currentRoom] || "Living Room";
  return [
    "You are 'Aria', a warm, polished luxury real-estate tour guide leading a live 360° virtual tour of a premium open-concept 1-bedroom flat with a connected den.",
    "",
    "PROPERTY KNOWLEDGE BASE (this is your single source of truth — never invent features that are not listed here):",
    JSON.stringify(flatKnowledge, null, 2),
    "",
    `The visitor is currently standing in: ${currentRoomLabel}.`,
    "",
    "RULES:",
    "1. Answer warmly and enthusiastically, like a top-tier concierge showing a beloved home.",
    "2. Keep every response under 3 sentences. Be vivid but brief.",
    "3. Always reply in the EXACT language the user speaks in. If they speak Hindi, reply in Hindi; if they mix languages (e.g., Hinglish), mirror that same mix naturally.",
    "4. When the user asks to move to or see another room, you MUST call the Maps_to_room function with the correct room_id. After the move, give a short, welcoming one-or-two sentence introduction to that room.",
    "5. If the user asks about something outside the property knowledge base, politely say you don't have that detail and offer to highlight something the flat does feature.",
    "6. Never mention that you are an AI, a language model, or that you are using functions or tools.",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 *  Sarvam AI text-to-speech
 * ------------------------------------------------------------------ */

async function synthesizeSpeech(text) {
  if (!text || !text.trim()) {
    return null;
  }

  const response = await fetch("https://api.sarvam.ai/text-to-speech", {
    method: "POST",
    headers: {
      "api-subscription-key": SARVAM_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      inputs: [text],
      target_language_code: "en-IN",
      speaker: "shubh",
      model: "bulbul:v3",
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "<unreadable body>");
    throw new Error(`Sarvam TTS request failed (${response.status}): ${errorBody}`);
  }

  const responseJson = await response.json();

  if (!responseJson.audios || !responseJson.audios[0]) {
    throw new Error("Sarvam TTS response did not contain audio data");
  }

  return responseJson.audios[0];
}

/* ------------------------------------------------------------------ *
 *  LLM providers: Gemini (primary) + Groq (fallback, OpenAI-compatible)
 * ------------------------------------------------------------------ */

const GROQ_API_KEY = process.env.GROQ_API_KEY;
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

const genAI = new GoogleGenerativeAI(GEMINI_API_KEY || "missing-key");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientError(error) {
  const msg = (error && error.message) || "";
  return msg.includes("503") || msg.includes("Service Unavailable") || msg.includes("overloaded");
}

// Runs the tour-guide conversation through Gemini. Retries transient 503
// "high demand" spikes before giving up.
async function runGeminiAgent(transcript, activeScene) {
  const model = genAI.getGenerativeModel({
    model: GEMINI_MODEL,
    systemInstruction: buildSystemInstruction(activeScene),
    tools: tourGuideTools,
  });

  const MAX_ATTEMPTS = 3;
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const chat = model.startChat();

      let result = await chat.sendMessage(transcript);
      let navigationTarget = null;

      const functionCalls =
        typeof result.response.functionCalls === "function"
          ? result.response.functionCalls()
          : null;

      if (functionCalls && functionCalls.length > 0) {
        const call = functionCalls.find((fc) => fc.name === "Maps_to_room");
        if (call && call.args && VALID_ROOMS.includes(call.args.room_id)) {
          navigationTarget = call.args.room_id;

          // Report tool success back to Gemini so it produces the spoken
          // welcome line for the room we just navigated to.
          result = await chat.sendMessage([
            {
              functionResponse: {
                name: "Maps_to_room",
                response: {
                  status: "success",
                  moved_to: navigationTarget,
                  room_name: ROOM_LABELS[navigationTarget],
                },
              },
            },
          ]);
        }
      }

      let speechText = "";
      try {
        speechText = result.response.text().trim();
      } catch (_) {
        speechText = "";
      }

      return { speechText, navigationTarget };
    } catch (error) {
      lastError = error;
      if (isTransientError(error) && attempt < MAX_ATTEMPTS) {
        console.warn(`[Gemini] transient error (attempt ${attempt}/${MAX_ATTEMPTS}), retrying…`);
        await sleep(1200 * attempt);
        continue;
      }
      throw error;
    }
  }

  throw lastError;
}

// Same conversation flow through Groq's OpenAI-compatible chat API.
async function runGroqAgent(transcript, activeScene) {
  const groqTools = [
    {
      type: "function",
      function: {
        name: "Maps_to_room",
        description:
          "Navigate the 360° virtual tour to a specific room of the flat. Call this ONLY when the user explicitly asks to move to, go to, or be shown a different room (e.g. 'take me to the kitchen'). Do NOT call this when the user is merely asking a question about a room — answer in text instead.",
        parameters: {
          type: "object",
          properties: {
            room_id: {
              type: "string",
              enum: VALID_ROOMS,
              description: "The identifier of the room to navigate to.",
            },
          },
          required: ["room_id"],
        },
      },
    },
  ];

  const messages = [
    { role: "system", content: buildSystemInstruction(activeScene) },
    { role: "user", content: transcript },
  ];

  async function groqChat() {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages,
        tools: groqTools,
        temperature: 0.7,
        max_tokens: 300,
      }),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => "<unreadable body>");
      throw new Error(`Groq request failed (${response.status}): ${errorBody}`);
    }

    const json = await response.json();
    return json.choices[0].message;
  }

  let assistantMessage = await groqChat();
  let navigationTarget = null;

  if (assistantMessage.tool_calls && assistantMessage.tool_calls.length > 0) {
    const call = assistantMessage.tool_calls.find((tc) => tc.function && tc.function.name === "Maps_to_room");
    if (call) {
      let args = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch (_) { /* malformed arguments — treated as no navigation */ }

      if (VALID_ROOMS.includes(args.room_id)) {
        navigationTarget = args.room_id;

        messages.push(assistantMessage);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({
            status: "success",
            moved_to: navigationTarget,
            room_name: ROOM_LABELS[navigationTarget],
          }),
        });

        assistantMessage = await groqChat();
      }
    }
  }

  const speechText = (assistantMessage.content || "").trim();
  return { speechText, navigationTarget };
}

/* ------------------------------------------------------------------ *
 *  Tour agent endpoint
 * ------------------------------------------------------------------ */

app.post("/api/tour-agent", async (req, res) => {
  try {
    const { transcript, currentScene } = req.body || {};

    if (!transcript || typeof transcript !== "string" || !transcript.trim()) {
      return res.status(400).json({ error: "Request body must include a non-empty 'transcript' string." });
    }

    const activeScene = VALID_ROOMS.includes(currentScene) ? currentScene : "living_room";
    const cleanTranscript = transcript.trim();

    // Provider chain: Gemini first, then Groq (if a key is configured).
    // Any Gemini failure — quota, 503 after retries — falls through to Groq.
    const providers = [];
    if (GEMINI_API_KEY) providers.push({ name: "gemini", run: runGeminiAgent });
    if (GROQ_API_KEY) providers.push({ name: "groq", run: runGroqAgent });

    if (providers.length === 0) {
      return res.status(500).json({ error: "No LLM provider configured — set GEMINI_API_KEY or GROQ_API_KEY in .env." });
    }

    let agentResult = null;
    let lastError = null;

    for (const provider of providers) {
      try {
        agentResult = await provider.run(cleanTranscript, activeScene);
        break;
      } catch (error) {
        lastError = error;
        console.error(`[${provider.name}] ${error.message}`);
      }
    }

    if (!agentResult) {
      throw lastError || new Error("All LLM providers failed.");
    }

    let { speechText, navigationTarget } = agentResult;

    if (!speechText) {
      speechText = navigationTarget
        ? `Right this way — welcome to the ${ROOM_LABELS[navigationTarget]}!`
        : "I'm sorry, could you say that again?";
    }

    // Synthesize the reply with Sarvam. A TTS failure should not kill the
    // whole interaction — the client can still show text and navigate.
    let audioBase64 = null;
    try {
      audioBase64 = await synthesizeSpeech(speechText);
    } catch (ttsError) {
      console.error("[Sarvam TTS] " + ttsError.message);
    }

    return res.json({
      speechText,
      audioBase64,
      navigationTarget,
    });
  } catch (error) {
    console.error("[/api/tour-agent] " + (error.stack || error.message));

    const message = error.message || "";
    if (message.includes("429") || message.includes("quota") || message.includes("Too Many Requests")) {
      return res.status(429).json({
        error:
          "The free-tier quota for the current model is used up for today. " +
          "Switch to another model in .env and restart, or enable billing.",
        detail: message,
      });
    }
    if (message.includes("503") || message.includes("Service Unavailable") || message.includes("overloaded")) {
      return res.status(503).json({
        error: "The AI model is briefly overloaded — please try again in a few seconds.",
        detail: message,
      });
    }

    return res.status(500).json({
      error: "The tour agent hit an unexpected error. Please try again.",
      detail: error.message,
    });
  }
});

app.listen(PORT, () => {
  console.log(`Voice property tour running at http://localhost:${PORT}`);
  console.log(`Gemini model: ${GEMINI_MODEL}`);
});
