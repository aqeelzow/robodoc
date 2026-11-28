import { pushToTalkCancelsNow } from "../../shared/estop.js";

const REPEAT_MS = 700;
const WORD_SCORE = 0.75;

let robotStatus = "idle";
let lastFire = 0;

export function noteEstopRobot(status) {
  robotStatus = status || "idle";
}

function fire() {
  const now = Date.now();
  if (now - lastFire < REPEAT_MS) return;
  lastFire = now;
  robotStatus = "stopped";
  window.dispatchEvent(new CustomEvent("robodoc-estop"));
  fetch("/api/estop", { method: "POST", keepalive: true, cache: "no-store" }).catch(() => {});
}

function watchPushToTalk() {
  let down = false;

  window.addEventListener("keydown", (event) => {
    if (event.repeat || down) return;
    const combo = event.ctrlKey && event.altKey && (event.key === "Control" || event.key === "Alt");
    if (!combo) return;
    down = true;
    if (pushToTalkCancelsNow(robotStatus)) fire();
  });

  const release = (event) => {
    if (!event.ctrlKey || !event.altKey) down = false;
  };
  window.addEventListener("keyup", release);
  window.addEventListener("blur", () => {
    down = false;
  });
}

async function listenForStop(button) {
  button.textContent = "Loading ear…";
  const tf = await import("@tensorflow/tfjs");
  const speechCommands = await import("@tensorflow-models/speech-commands");
  await tf.ready();
  const modelUrl = new URL("/models/estop/model.json", window.location.origin).href;
  const metadataUrl = new URL("/models/estop/metadata.json", window.location.origin).href;
  const recognizer = speechCommands.create("BROWSER_FFT", null, modelUrl, metadataUrl);
  await recognizer.ensureModelLoaded();
  const labels = recognizer.wordLabels();

  await recognizer.listen((result) => {
    const scores = result.scores;
    let best = 0;
    let score = 0;
    for (let i = 0; i < scores.length; i += 1) {
      if (scores[i] > score) {
        score = scores[i];
        best = i;
      }
    }
    if (labels[best] === "stop" && score >= WORD_SCORE) fire();
  }, {
    includeSpectrogram: false,
    probabilityThreshold: WORD_SCORE,
    invokeCallbackOnNoiseAndUnknown: false,
    overlapFactor: 0.8,
  });

  button.classList.add("live");
  button.textContent = "Hearing stop";
}

/**
 * Ctrl+Alt retracts a moving arm without waiting for VoiceOS.
 * The button starts an on-device listener for the word "stop", used when the
 * handoff has been asked for but the arm has not started.
 */
export function startEstopListener() {
  const button = document.getElementById("estop-ear");
  watchPushToTalk();
  if (!button) return;

  let started = false;
  button.addEventListener("click", () => {
    if (started) return;
    started = true;
    listenForStop(button).catch((error) => {
      started = false;
      button.classList.remove("live");
      button.textContent = "Ear failed";
      console.warn("[estop] local listener failed", error);
    });
  });
}
