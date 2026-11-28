import { normalizePhrase } from "./commands.js";

/** How long a spoken hand or return is refused after a stop, so a late VoiceOS tool call cannot restart the arm. */
export const VOICE_HOLD_MS = 5000;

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
