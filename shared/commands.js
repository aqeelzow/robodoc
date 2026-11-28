/** Shared command contract for the bridge server and the VoiceOS MCP server. */

export const INSTRUMENTS = Object.freeze([
  "scalpel",
  "forceps",
  "scissors",
  "needle_driver",
  "hemostat",
  "retractor",
  "suction",
]);

export const INSTRUMENT_LABELS = Object.freeze({
  scalpel: "scalpel",
  forceps: "forceps",
  scissors: "scissors",
  needle_driver: "needle driver",
  hemostat: "hemostat",
  retractor: "retractor",
  suction: "suction",
});

/** Longer aliases first so "needle holder" wins over shorter fragments. */
export const INSTRUMENT_ALIASES = Object.freeze([
  ["needle holder", "needle_driver"],
  ["needleholder", "needle_driver"],
  ["needle driver", "needle_driver"],
  ["tweezers", "forceps"],
  ["tweezer", "forceps"],
  ["hemostat", "hemostat"],
  ["clamps", "hemostat"],
  ["clamp", "hemostat"],
  ["forceps", "forceps"],
  ["scissors", "scissors"],
  ["retractor", "retractor"],
  ["suction", "suction"],
  ["scalpel", "scalpel"],
  ["knives", "scalpel"],
  ["knife", "scalpel"],
  ["blades", "scalpel"],
  ["blade", "scalpel"],
]);

export const COMMAND = Object.freeze({
  HAND_INSTRUMENT: "robot.hand_instrument",
  RETURN_INSTRUMENT: "robot.return_instrument",
  SWAP_INSTRUMENT: "robot.swap_instrument",
  COUNT_INSTRUMENTS: "robot.count_instruments",
  STOP: "robot.stop",
  RESUME: "robot.resume",
  RESET: "robot.reset",
  LIST_STUDIES: "imaging.list_studies",
  OPEN_STUDY: "imaging.open_study",
  SLICE: "imaging.slice",
  ZOOM: "imaging.zoom",
  PAN: "imaging.pan",
  WINDOW: "imaging.window",
  RESET_VIEW: "imaging.reset_view",
  CLOSE: "imaging.close",
  TOGGLE_OVERLAY: "ar.toggle_overlay",
  RESET_ALL: "system.reset_all",
});

/** y is negative upward. Zoom 1 forces pan back to center. */
export const ZOOM_REGIONS = Object.freeze({
  center: { x: 0, y: 0 },
  upper_left: { x: -0.5, y: -0.5 },
  upper_right: { x: 0.5, y: -0.5 },
  lower_left: { x: -0.5, y: 0.5 },
  lower_right: { x: 0.5, y: 0.5 },
  left: { x: -0.5, y: 0 },
  right: { x: 0.5, y: 0 },
  top: { x: 0, y: -0.5 },
  bottom: { x: 0, y: 0.5 },
});

export const WINDOW_PRESETS = Object.freeze([
  "default",
  "lung",
  "bone",
  "soft_tissue",
  "brain",
]);

export const NO_STUDY_MESSAGE = "No scan is open. Say 'pull up the CT' first.";
export const UNKNOWN_MESSAGE = "I didn't catch that.";

export function normalizePhrase(raw) {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\btodays\b/g, "today")
    .replace(/\byesterdays\b/g, "yesterday")
    .replace(/[_-]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findInstrument(raw) {
  const text = normalizePhrase(raw);
  if (!text) return null;
  for (const [alias, id] of INSTRUMENT_ALIASES) {
    if (text.includes(alias)) return id;
  }
  return null;
}

export function resolveInstrument(raw) {
  return findInstrument(raw);
}

export function resolveRegion(raw) {
  if (raw == null || raw === "") return null;
  const key = normalizePhrase(raw).replace(/\s+/g, "_");
  return Object.prototype.hasOwnProperty.call(ZOOM_REGIONS, key) ? key : null;
}

export function resolvePreset(raw) {
  if (raw == null || raw === "") return null;
  const key = normalizePhrase(raw).replace(/\s+/g, "_");
  return WINDOW_PRESETS.includes(key) ? key : null;
}

export function resolveModality(raw) {
  const text = normalizePhrase(raw);
  if (!text) return null;
  if (text === "ct" || text === "cat" || text === "cat scan") return "CT";
  if (text === "xr" || text === "xray" || text === "x ray" || text === "radiograph") return "XR";
  if (text === "mri" || text === "mr") return "MRI";
  return null;
}

export function instrumentLabel(id) {
  return INSTRUMENT_LABELS[id] ?? id;
}

export function capitalize(text) {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
