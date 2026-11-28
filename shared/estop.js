import { normalizePhrase } from "./commands.js";

/**
 * How long a spoken hand or return is refused after a stop.
 * VoiceOS can still be deciding on the original "give me the scalpel" after the surgeon has already said stop.
 */
export const VOICE_HOLD_MS = 12000;

/** Ctrl+Alt is VoiceOS's talk key. While the arm is already moving, that key cancels immediately. */
export function pushToTalkCancelsNow(status) {
  return status === "busy";
}

export const ESTOP_HOLD_MESSAGE = "Stopped. The arm stays put for a moment.";

/**
 * True when the utterance contains a hard stop word.
 * Matched locally, before any language model chooses a tool.
 */
export function isEstopPhrase(raw) {
  const phrase = normalizePhrase(raw);
  if (!phrase) return false;
  return /\b(stop|freeze|halt)\b/.test(phrase);
}
