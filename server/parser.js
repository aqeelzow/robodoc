import { COMMAND, findInstrument, normalizePhrase } from "../shared/commands.js";

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const NUMBER_TOKEN = String.raw`\d+|${Object.keys(NUMBER_WORDS).join("|")}`;

const REGION_PHRASES = [
  ["upper left", "upper_left"],
  ["top left", "upper_left"],
  ["upper right", "upper_right"],
  ["top right", "upper_right"],
  ["lower left", "lower_left"],
  ["bottom left", "lower_left"],
  ["lower right", "lower_right"],
  ["bottom right", "lower_right"],
  ["center", "center"],
  ["left", "left"],
  ["right", "right"],
  ["top", "top"],
  ["bottom", "bottom"],
];

function parseNumber(token) {
  if (/^\d+$/.test(token)) return Number(token);
  return NUMBER_WORDS[token] ?? null;
}

function regionIn(text) {
  for (const [phrase, id] of REGION_PHRASES) {
    if (text.includes(phrase)) return id;
  }
  return null;
}

/**
 * Keyword parser for the fallback text box.
 * Spoken slice numbers are 1-based ("slice 30" is the 30th image). The API index is 0-based.
 * Returns `{ type, args }` or null when nothing matches.
 */
export function parseCommand(text) {
  const phrase = normalizePhrase(text);
  if (!phrase) return null;

  if (/^(resume|continue|carry on|unfreeze)( the)?( robot| arm)?$/.test(phrase)) {
    return { type: COMMAND.RESUME, args: {} };
  }
  if (/^(stop|freeze|halt)$/.test(phrase) || /^(stop|freeze|halt)( the)?( robot| arm)?$/.test(phrase)) {
    return { type: COMMAND.STOP, args: {} };
  }

  if (/\breset all\b/.test(phrase) || /\breset everything\b/.test(phrase) || phrase === "start over") {
    return { type: COMMAND.RESET_ALL, args: {} };
  }

  if (/\breset (the )?view\b/.test(phrase) || phrase === "default view") {
    return { type: COMMAND.RESET_VIEW, args: {} };
  }

  if (phrase === "reset" || /^reset (the )?(robot|arm|instruments|tray)$/.test(phrase)) {
    return { type: COMMAND.RESET, args: {} };
  }

  if (
    phrase === "count"
    || /\bcount instruments\b/.test(phrase)
    || /\binstrument count\b/.test(phrase)
    || /\bmissing anything\b/.test(phrase)
    || /\baccounted for\b/.test(phrase)
    || /\beverything (back|accounted)\b/.test(phrase)
  ) {
    return { type: COMMAND.COUNT_INSTRUMENTS, args: {} };
  }

  if (/^close( (the )?(study|scan|image|viewer|x ray|ct))?$/.test(phrase)) {
    return { type: COMMAND.CLOSE, args: {} };
  }

  if (/\b(hide|dismiss) (the )?(overlay|hologram)\b/.test(phrase) || /\b(overlay|hologram) off\b/.test(phrase)) {
    return { type: COMMAND.TOGGLE_OVERLAY, args: { visible: false } };
  }
  if (/\b(show|display|turn on) (the )?(overlay|hologram)\b/.test(phrase) || /\b(overlay|hologram) on\b/.test(phrase)) {
    return { type: COMMAND.TOGGLE_OVERLAY, args: { visible: true } };
  }

  const windowName = phrase.match(/\b(soft tissue|lung|bone|brain|default)\b/);
  if (windowName && (/\bwindows?\b/.test(phrase) || /\bswitch to\b/.test(phrase))) {
    return { type: COMMAND.WINDOW, args: { preset: windowName[1].replaceAll(" ", "_") } };
  }

  if (/\b(go to the middle|middle slice)\b/.test(phrase) || phrase === "middle") {
    return { type: COMMAND.SLICE, args: { position: "middle" } };
  }
  if (/\b(first slice|go to the first|go to the start|go to the beginning)\b/.test(phrase)) {
    return { type: COMMAND.SLICE, args: { position: "first" } };
  }
  if (/\b(last slice|go to the last|go to the end)\b/.test(phrase)) {
    return { type: COMMAND.SLICE, args: { position: "last" } };
  }

  const stepped = phrase.match(new RegExp(String.raw`\b(?:go\s+)?(forward|ahead|back|backward)\s+(${NUMBER_TOKEN})(?:\s+slices?)?\b`));
  if (stepped) {
    const amount = parseNumber(stepped[2]);
    const sign = stepped[1] === "forward" || stepped[1] === "ahead" ? 1 : -1;
    return { type: COMMAND.SLICE, args: { delta: sign * amount } };
  }
  if (/^(next|next slice|slice forward|go forward)$/.test(phrase)) {
    return { type: COMMAND.SLICE, args: { delta: 1 } };
  }
  if (/^(previous|previous slice|prev slice|go back|back)$/.test(phrase)) {
    return { type: COMMAND.SLICE, args: { delta: -1 } };
  }

  const sliceNumber = phrase.match(/\bslice (\d+)\b/);
  if (sliceNumber) {
    return { type: COMMAND.SLICE, args: { index: Number(sliceNumber[1]) - 1 } };
  }

  if (/\bzoom\b/.test(phrase)) {
    const args = {};
    const level = phrase.match(/\bzoom(?: to| set to| set)? (\d+(?:\.\d+)?)\b/);
    if (/\bzoom out\b/.test(phrase)) args.action = "out";
    else if (level && !/\bzoom in\b/.test(phrase)) {
      args.action = "set";
      args.level = Number(level[1]);
    } else args.action = "in";
    const region = regionIn(phrase);
    if (region) args.region = region;
    return { type: COMMAND.ZOOM, args };
  }

  const pan = phrase.match(/\bpan (left|right|up|down)(?: (a )?(small|large))?\b/);
  if (pan) {
    const args = { direction: pan[1] };
    if (pan[3]) args.amount = pan[3];
    return { type: COMMAND.PAN, args };
  }

  if (/\b(return|put back|take back|give back)\b/.test(phrase)) {
    const instrument = findInstrument(phrase);
    if (instrument) return { type: COMMAND.RETURN_INSTRUMENT, args: { instrument } };
  }

  if (/\b(hand|give|pass|gimme|need)\b/.test(phrase)) {
    const instrument = findInstrument(phrase);
    if (instrument) return { type: COMMAND.HAND_INSTRUMENT, args: { instrument } };
  }

  if (/\b(pull up|open|bring up|show me|display|load)\b/.test(phrase) && /\b(ct|cat scan|x ray|xray|mri|scan|study|image|abdomen|chest|head)\b/.test(phrase)) {
    const args = {};
    if (/\bx ray\b|\bxray\b|\bradiograph\b/.test(phrase)) args.modality = "XR";
    else if (/\bct\b|\bcat scan\b/.test(phrase)) args.modality = "CT";
    else if (/\bmri\b/.test(phrase)) args.modality = "MRI";
    if (/\babdomen|abdominal\b/.test(phrase)) args.bodyPart = "abdomen";
    else if (/\bchest\b/.test(phrase)) args.bodyPart = "chest";
    else if (/\bhead\b/.test(phrase)) args.bodyPart = "head";
    const when = phrase.match(/\b(today|yesterday|latest|newest|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
    if (when) args.when = when[1] === "newest" ? "latest" : when[1];
    return { type: COMMAND.OPEN_STUDY, args };
  }

  if (/\b(list|what) (studies|scans|images)\b/.test(phrase) || phrase === "studies" || phrase === "list studies") {
    return { type: COMMAND.LIST_STUDIES, args: {} };
  }

  return null;
}
