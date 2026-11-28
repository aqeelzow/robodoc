import { pushToTalkCancelsNow } from "../../shared/estop.js";

const REPEAT_MS = 700;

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

/** Ctrl+Alt retracts a moving arm. Saying "stop" into VoiceOS does not. */
export function startEstopListener() {
  watchPushToTalk();
}
