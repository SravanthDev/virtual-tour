"use strict";

/* ------------------------------------------------------------------ *
 *  Pannellum 360° viewer setup
 * ------------------------------------------------------------------ */

const ROOM_LABELS = {
  living_room: "Living Room",
  kitchen: "Kitchen",
  bedroom: "Master Bedroom",
  bathroom: "Bathroom",
};

const viewer = pannellum.viewer("tour-viewer", {
  default: {
    firstScene: "living_room",
    sceneFadeDuration: 900,
    autoLoad: true,
  },
  scenes: {
    living_room: {
      title: "Living Room",
      type: "equirectangular",
      panorama: "Living Room.jpg",
      hfov: 105,
      pitch: 0,
      yaw: 0,
    },
    kitchen: {
      title: "Kitchen",
      type: "equirectangular",
      panorama: "Kitchen.jpg",
      hfov: 105,
      pitch: 0,
      yaw: 0,
    },
    bedroom: {
      title: "Master Bedroom",
      type: "equirectangular",
      panorama: "Bedroom.jpg",
      hfov: 105,
      pitch: 0,
      yaw: 0,
    },
    bathroom: {
      title: "Bathroom",
      type: "equirectangular",
      panorama: "Bathroom.jpg",
      hfov: 105,
      pitch: 0,
      yaw: 0,
    },
  },
});

let currentScene = "living_room";

viewer.on("scenechange", (sceneId) => {
  currentScene = sceneId;
  roomChip.textContent = ROOM_LABELS[sceneId] || sceneId;
});

/* ------------------------------------------------------------------ *
 *  UI elements + state handling
 * ------------------------------------------------------------------ */

const micButton = document.getElementById("mic-button");
const statusText = document.getElementById("status-text");
const transcriptText = document.getElementById("transcript-text");
const roomChip = document.getElementById("room-chip");

const UI_STATES = {
  idle: { status: "Tap to Speak", classes: [] },
  listening: { status: "Listening…", classes: ["listening"] },
  thinking: { status: "Thinking…", classes: ["thinking"] },
  speaking: { status: "Speaking…", classes: ["thinking"] },
};

function setUiState(stateName) {
  const state = UI_STATES[stateName] || UI_STATES.idle;
  statusText.textContent = state.status;
  micButton.classList.remove("listening", "thinking");
  state.classes.forEach((cls) => micButton.classList.add(cls));
  micButton.disabled = stateName === "thinking" || stateName === "speaking";
}

function showTranscript(text, isPlaceholder = false) {
  transcriptText.innerHTML = "";
  if (isPlaceholder) {
    const span = document.createElement("span");
    span.className = "placeholder";
    span.textContent = text;
    transcriptText.appendChild(span);
  } else {
    transcriptText.textContent = text;
  }
}

/* ------------------------------------------------------------------ *
 *  Web Speech API — speech to text
 * ------------------------------------------------------------------ */

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let isListening = false;

if (!SpeechRecognition) {
  setUiState("idle");
  statusText.textContent = "Voice Not Supported";
  micButton.disabled = true;
  showTranscript(
    "This browser doesn't support the Web Speech API. Please use Google Chrome or Microsoft Edge.",
    true
  );
} else {
  recognition = new SpeechRecognition();
  recognition.lang = "en-IN";
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;

  recognition.onstart = () => {
    isListening = true;
    setUiState("listening");
    showTranscript("Listening… go ahead.", true);
  };

  recognition.onresult = (event) => {
    let interim = "";
    let finalTranscript = "";

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const chunk = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += chunk;
      } else {
        interim += chunk;
      }
    }

    if (interim) {
      showTranscript(interim);
    }

    if (finalTranscript.trim()) {
      showTranscript("You: " + finalTranscript.trim());
      sendToTourAgent(finalTranscript.trim());
    }
  };

  recognition.onerror = (event) => {
    isListening = false;
    if (event.error === "no-speech") {
      showTranscript("I didn't catch that — tap the mic and try again.", true);
    } else if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      showTranscript("Microphone access was blocked. Please allow the mic in your browser settings.", true);
    } else if (event.error !== "aborted") {
      showTranscript("Speech recognition error: " + event.error, true);
    }
    setUiState("idle");
  };

  recognition.onend = () => {
    isListening = false;
    // Only reset to idle if we're not mid-request (thinking/speaking states
    // manage their own transitions back to idle).
    if (!micButton.disabled) {
      setUiState("idle");
    }
  };

  micButton.addEventListener("click", () => {
    if (isListening) {
      recognition.stop();
      setUiState("idle");
      return;
    }
    try {
      recognition.start();
    } catch (_) {
      // start() throws if called while already active; safe to ignore.
    }
  });
}

/* ------------------------------------------------------------------ *
 *  Backend communication
 * ------------------------------------------------------------------ */

async function sendToTourAgent(transcript) {
  setUiState("thinking");

  try {
    const response = await fetch("/api/tour-agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        transcript: transcript,
        currentScene: currentScene,
      }),
    });

    if (!response.ok) {
      let message = "The tour guide is unavailable right now.";
      try {
        const errJson = await response.json();
        if (errJson && errJson.error) message = errJson.error;
      } catch (_) { /* non-JSON error body */ }
      throw new Error(message);
    }

    const payload = await response.json();
    handleAgentResponse(payload);
  } catch (error) {
    console.error("[tour-agent] " + error.message);
    showTranscript("⚠ " + error.message, true);
    setUiState("idle");
  }
}

/* ------------------------------------------------------------------ *
 *  Response handling: navigation + audio playback
 * ------------------------------------------------------------------ */

function handleAgentResponse(payload) {
  const { speechText, audioBase64, navigationTarget } = payload || {};

  // 1. Navigate the panorama if Gemini triggered the Maps_to_room tool.
  if (navigationTarget && viewer.getConfig().scenes[navigationTarget]) {
    viewer.loadScene(navigationTarget);
  }

  // 2. Show the guide's reply as text.
  if (speechText) {
    showTranscript("Guide: " + speechText);
  }

  // 3. Play the synthesized voice.
  if (audioBase64) {
    setUiState("speaking");

    const audio = new Audio("data:audio/wav;base64," + audioBase64);

    const finish = () => setUiState("idle");
    audio.addEventListener("ended", finish);
    audio.addEventListener("error", () => {
      console.error("[audio] Failed to decode or play the synthesized speech.");
      finish();
    });

    audio.play().catch((playError) => {
      console.error("[audio] Playback blocked: " + playError.message);
      finish();
    });
  } else {
    // No audio (TTS failed server-side) — text is still on screen.
    setUiState("idle");
  }
}
