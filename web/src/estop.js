import { isEstopPhrase } from "../../shared/estop.js";

const REPEAT_MS = 1500;

/**
 * Local hard stop. Chrome hears "stop", "freeze", or "halt" on this machine
 * and posts /api/estop immediately. VoiceOS is not on this path.
 * The driver clicks the button once so the browser may use the microphone.
 */
export function startEstopListener() {
  const button = document.getElementById("estop-ear");
  if (!button) return;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    button.textContent = "Instant stop needs Chrome";
    button.disabled = true;
    return;
  }

  let armed = false;
  let lastFire = 0;
  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";

  try {
    const GrammarList = window.SpeechGrammarList || window.webkitSpeechGrammarList;
    if (GrammarList) {
      const grammars = new GrammarList();
      grammars.addFromString("#JSGF V1.0; grammar estop; public <estop> = stop | freeze | halt ;", 1);
      recognition.grammars = grammars;
    }
  } catch {
    // The grammar list is optional. Open-word recognition still checks the phrase.
  }

  function fire() {
    const now = Date.now();
    if (now - lastFire < REPEAT_MS) return;
    lastFire = now;
    fetch("/api/estop", { method: "POST", keepalive: true, cache: "no-store" }).catch(() => {});
  }

  recognition.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const text = event.results[i][0]?.transcript ?? "";
      if (isEstopPhrase(text)) {
        fire();
        return;
      }
    }
  };

  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      armed = false;
      button.classList.remove("live");
      button.textContent = "Mic blocked";
    }
  };

  recognition.onend = () => {
    if (!armed) return;
    window.setTimeout(() => {
      if (armed) start();
    }, 200);
  };

  function start() {
    try {
      recognition.start();
      button.classList.add("live");
      button.textContent = "Hearing stop";
    } catch {
      // start() throws if a session is already running. The live label still stands.
    }
  }

  button.addEventListener("click", () => {
    armed = true;
    start();
  });
}
