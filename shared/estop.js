import { normalizePhrase } from "./commands.js";

/** Ctrl+Alt is VoiceOS's talk key. While the arm is already moving, that key cancels immediately. */
export function pushToTalkCancelsNow(status) {
  return status === "busy";
}

/**
 * True when the utterance contains a hard stop word.
 * Matched locally, before any language model chooses a tool.
 */
export function isEstopPhrase(raw) {
  const phrase = normalizePhrase(raw);
  if (!phrase) return false;
  return /\b(stop|freeze|halt)\b/.test(phrase);
}
