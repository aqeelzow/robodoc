/**
 * Single source of truth for every tool VoiceOS sees.
 *
 * index.js serves these over MCP, and build-manifest.js writes the same
 * definitions into voiceos.integration.json, so the two can never drift.
 * Descriptions are routing rules for the VoiceOS agent: what the tool does,
 * when to use it, and the phrases a surgeon actually says.
 */

export const INSTRUMENTS = [
  "scalpel",
  "forceps",
  "scissors",
  "needle_driver",
  "hemostat",
  "retractor",
  "suction",
];

const INSTRUMENT_LABELS = {
  scalpel: "Scalpel",
  forceps: "Forceps",
  scissors: "Scissors",
  needle_driver: "Needle driver",
  hemostat: "Hemostat (clamp)",
  retractor: "Retractor",
  suction: "Suction",
};

export const REGIONS = [
  "center",
  "upper_left",
  "upper_right",
  "lower_left",
  "lower_right",
  "left",
  "right",
  "top",
  "bottom",
];

export const WINDOW_PRESETS = ["default", "lung", "bone", "soft_tissue"];

const NO_ARGS = { type: "object", properties: {}, additionalProperties: false };

const instrumentArg = {
  type: "string",
  enum: INSTRUMENTS,
  description:
    "Which instrument. Map spoken synonyms: 'clamp' or 'hemostat' = hemostat, " +
    "'needle holder' or 'needle driver' = needle_driver, 'tweezers' or 'pickups' = forceps, " +
    "'knife' or 'blade' = scalpel, 'sucker' = suction.",
};

function select(bind, label) {
  return {
    type: "select",
    bind: `{{${bind}}}`,
    label,
    required: true,
    options: INSTRUMENTS.map((value) => ({ label: INSTRUMENT_LABELS[value], value })),
  };
}

const instrumentSelect = select("instrument", "Instrument");

const MANY_IN_ONE_BREATH =
  "If the surgeon asks for several instruments in one breath, call this tool once per instrument, " +
  "back to back: the robot queues them and does them in order. " +
  "If the surgeon asks for one instrument AND gives one back in the same breath, use swap_instruments instead.";

function card(title, children, confirmLabel, color = "accent") {
  return {
    schemaVersion: 1,
    root: {
      type: "card",
      title,
      children,
      footer: [
        {
          type: "actions",
          items: [
            { label: "Cancel", role: "cancel" },
            { label: confirmLabel, role: "confirm", color },
          ],
        },
      ],
    },
  };
}

/**
 * name: MCP tool name (must match the manifest exactly)
 * command: bridge command `type` for POST /api/command (null = handled locally)
 * confirmation: VoiceOS confirmation card, or undefined for no card
 */
export const TOOLS = [
  {
    name: "ping",
    title: "Check RoboDoc",
    command: null,
    description:
      "Check that RoboDoc is connected and the operating room system is running. " +
      "Use for 'ping RoboDoc', 'are you there RoboDoc', 'is RoboDoc online', 'RoboDoc status'.",
    inputSchema: NO_ARGS,
  },

  // ---------- Robot ----------
  {
    name: "hand_instrument",
    title: "Hand instrument",
    command: "robot.hand_instrument",
    description:
      "Have the robotic scrub assistant pick a surgical instrument off the tray and hand it to the surgeon. " +
      "Use when the surgeon asks for an instrument: 'hand me the scalpel', 'scalpel please', 'give me the forceps', " +
      "'I need the clamp', 'pass the needle holder', 'can I get suction'. Only one instrument per call. " +
      MANY_IN_ONE_BREATH + " To ask what is on the tray, use count_instruments instead.",
    inputSchema: {
      type: "object",
      properties: { instrument: instrumentArg },
      required: ["instrument"],
      additionalProperties: false,
    },
    confirmation: card(
      "Hand instrument to surgeon",
      [
        { type: "text", text: "The robot arm will pick this up from the tray and hand it over.", variant: "body", color: "muted" },
        instrumentSelect,
      ],
      "Hand it over",
    ),
  },
  {
    name: "return_instrument",
    title: "Return instrument",
    command: "robot.return_instrument",
    description:
      "Have the robot take an instrument back from the surgeon and put it back on the tray. " +
      "Use for 'take the scalpel back', 'return the forceps', 'I'm done with the clamp', " +
      "'put the scissors back', 'back on the tray'. Only one instrument per call. " + MANY_IN_ONE_BREATH,
    inputSchema: {
      type: "object",
      properties: { instrument: instrumentArg },
      required: ["instrument"],
      additionalProperties: false,
    },
    confirmation: card(
      "Return instrument to tray",
      [
        { type: "text", text: "The robot arm will take this from the surgeon and put it back on the tray.", variant: "body", color: "muted" },
        instrumentSelect,
      ],
      "Return it",
    ),
  },
  {
    name: "swap_instruments",
    title: "Swap instruments",
    command: "robot.swap_instrument",
    description:
      "Hand the surgeon one instrument and take another back from them in ONE robot motion: the arm brings the new " +
      "instrument, then takes the old one back to the tray. Use whenever the surgeon asks for an instrument and gives " +
      "one back in the same breath: 'hand me the suction and take the hemostat' (give suction, take hemostat), " +
      "'swap the clamp for the scissors' (give scissors, take clamp), 'trade you the forceps for the suction' " +
      "(give suction, take forceps), 'here, take this hemostat, give me the suction' (give suction, take hemostat), " +
      "'I'm done with the scalpel, pass the forceps' (give forceps, take scalpel). Prefer this over calling " +
      "hand_instrument and return_instrument separately. give = the instrument going TO the surgeon (must be on the tray); " +
      "take = the instrument coming BACK from the surgeon.",
    inputSchema: {
      type: "object",
      properties: {
        give: { ...instrumentArg, description: "The instrument to hand TO the surgeon (from the tray). " + instrumentArg.description },
        take: { ...instrumentArg, description: "The instrument to take BACK from the surgeon to the tray. " + instrumentArg.description },
      },
      required: ["give", "take"],
      additionalProperties: false,
    },
    confirmation: card(
      "Swap instruments",
      [
        { type: "text", text: "In one motion the robot arm hands over the first instrument and takes the second back to the tray.", variant: "body", color: "muted" },
        select("give", "Hand to surgeon"),
        select("take", "Take back"),
      ],
      "Swap them",
    ),
  },
  {
    name: "count_instruments",
    title: "Count instruments",
    command: "robot.count_instruments",
    description:
      "Count the surgical instruments and say which are on the tray and which are with the surgeon. " +
      "This is the safety count before closing the patient. Use for 'count', 'count instruments', " +
      "'instrument count', 'do a count', 'are we missing anything', 'is everything back on the tray', " +
      "'where is the scalpel', 'what's on the tray', 'are all instruments accounted for'. Read-only, nothing moves.",
    inputSchema: NO_ARGS,
  },
  {
    name: "stop_robot",
    title: "Stop robot",
    command: "robot.stop",
    description:
      "Immediately stop and freeze the robot arm, cancelling whatever it is doing. " +
      "Use for 'stop', 'stop!', 'stop the robot', 'freeze', 'halt', 'hold it', 'wait'. " +
      "Call this right away with no questions whenever the surgeon says stop.",
    inputSchema: NO_ARGS,
  },
  {
    name: "resume_robot",
    title: "Resume robot",
    command: "robot.resume",
    description:
      "Unfreeze the robot arm after a stop and continue the task it was doing when it was stopped, if any. " +
      "Use for 'resume', 'continue', 'carry on', 'go ahead', 'unfreeze the robot', 'okay, keep going'. " +
      "Only use after the arm was stopped.",
    inputSchema: NO_ARGS,
    confirmation: card(
      "Resume the robot arm",
      [{ type: "text", text: "The arm will start moving again and finish the task it was doing when it was stopped.", variant: "body", color: "muted" }],
      "Resume",
    ),
  },
  {
    name: "reset_robot",
    title: "Reset robot",
    command: "robot.reset",
    description:
      "Reset the robot only: send every instrument back to the tray and the arm to its home position. " +
      "Use for 'reset', 'reset the robot', 'reset the arm', 'arm home', 'unfreeze', 'resume' after a stop. " +
      "Does not touch the imaging viewer. For resetting the whole demo use reset_all.",
    inputSchema: NO_ARGS,
    confirmation: card(
      "Reset robot",
      [{ type: "text", text: "All instruments go back to the tray and the arm returns home.", variant: "body" }],
      "Reset robot",
      "warning",
    ),
  },

  // ---------- Imaging ----------
  {
    name: "list_studies",
    title: "List scans",
    command: "imaging.list_studies",
    description:
      "List the patient's available medical images (CT scans and X-rays) with their dates. " +
      "Use for 'what scans do we have', 'list the studies', 'what imaging is there', 'show me the study list'. " +
      "Also call this first when it is unclear which scan the surgeon wants.",
    inputSchema: NO_ARGS,
  },
  {
    name: "open_study",
    title: "Open scan",
    command: "imaging.open_study",
    description:
      "Open a patient's medical image (CT scan or X-ray) in the viewer. Use for 'pull up the CT', " +
      "'pull up Jordan's CT from Tuesday', 'show me the chest X-ray from today', 'bring up the abdomen scan', " +
      "'open the latest X-ray'. Fill only what the surgeon said: modality for CT or X-ray, bodyPart for chest or abdomen, " +
      "when for a day. If unsure which study, call list_studies first. " +
      "If the surgeon also asks to zoom, change slice or window in the same sentence, call those tools after this one.",
    inputSchema: {
      type: "object",
      properties: {
        studyId: { type: "string", description: "Exact study id like 's1', only if known from list_studies." },
        modality: { type: "string", enum: ["CT", "XR"], description: "CT for a CT or CAT scan, XR for an X-ray or radiograph." },
        bodyPart: { type: "string", description: "Body part, e.g. 'chest' or 'abdomen'." },
        when: { type: "string", description: "When it was taken, as spoken: a day name like 'tuesday', 'today', 'yesterday', 'latest'." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "change_slice",
    title: "Change slice",
    command: "imaging.slice",
    description:
      "Scroll through the slices of the open CT scan. Use exactly one argument. " +
      "'next slice' or 'forward one' = delta 1; 'previous slice' or 'back one' = delta -1; " +
      "'go forward ten' = delta 10; 'back five' or 'go back five slices' = delta -5; " +
      "'go to the middle' = position middle; 'first slice' or 'top of the stack' = position first; " +
      "'last slice' = position last; 'go to slice 40' = index 39 (index is zero-based, so subtract one from the spoken number).",
    inputSchema: {
      type: "object",
      properties: {
        delta: { type: "integer", description: "Slices to move: positive goes forward, negative goes back." },
        index: { type: "integer", description: "Zero-based slice to jump to. Spoken 'slice 40' is index 39." },
        position: { type: "string", enum: ["first", "middle", "last"], description: "Jump to the first, middle or last slice." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "zoom_image",
    title: "Zoom image",
    command: "imaging.zoom",
    description:
      "Zoom the open scan in or out, optionally onto one area of the image. " +
      "'zoom in' = action in; 'zoom out' = action out; 'zoom to 3x' or 'zoom level 3' = action set, level 3. " +
      "To zoom onto an area use action in plus region: 'zoom into the upper right' or 'zoom into the top right' = region upper_right; " +
      "'zoom in on the top left' = upper_left; 'bottom left' = lower_left; 'bottom right' = lower_right; " +
      "'look at the left side' = left; also right, top, bottom, center. Use this for moving or panning the view too, " +
      "e.g. 'move to the right side' = action in, region right.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["in", "out", "set"], description: "in, out, or set to an exact level." },
        level: { type: "number", minimum: 1, maximum: 8, description: "Zoom level from 1 to 8, only with action set." },
        region: { type: "string", enum: REGIONS, description: "Area of the image to center on. 'top right' = upper_right, 'bottom left' = lower_left." },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "set_window",
    title: "Change window",
    command: "imaging.window",
    description:
      "Change the brightness and contrast window preset of the open scan. " +
      "Use for 'switch to soft tissue window', 'soft tissue', 'bone window', 'show me the bones', " +
      "'lung window', 'lung settings', 'default window', 'normal contrast'.",
    inputSchema: {
      type: "object",
      properties: {
        preset: { type: "string", enum: WINDOW_PRESETS, description: "Window preset: default, lung, bone or soft_tissue." },
      },
      required: ["preset"],
      additionalProperties: false,
    },
  },
  {
    name: "reset_view",
    title: "Reset view",
    command: "imaging.reset_view",
    description:
      "Reset the scan view to no zoom, centered, default window, keeping the current slice. " +
      "Use for 'reset the view', 'reset the image', 'zoom all the way out', 'back to normal', 'fit to screen'.",
    inputSchema: NO_ARGS,
  },
  {
    name: "close_study",
    title: "Close scan",
    command: "imaging.close",
    description:
      "Close the open scan and go back to the study list. Use for 'close the scan', 'close the CT', " +
      "'close the image', 'I'm done with the X-ray', 'put the scan away'.",
    inputSchema: NO_ARGS,
  },

  // ---------- AR overlay ----------
  {
    name: "toggle_ar_overlay",
    title: "Scan overlay",
    command: "ar.toggle_overlay",
    description:
      "Show or hide the scan overlay floating over the patient in the operating room view. " +
      "Use for 'show the overlay', 'project the scan onto the patient', 'turn on the hologram' (visible true) " +
      "and 'hide the overlay', 'hide the hologram', 'turn off the overlay' (visible false). Needs a CT open.",
    inputSchema: {
      type: "object",
      properties: { visible: { type: "boolean", description: "true to show the overlay, false to hide it." } },
      required: ["visible"],
      additionalProperties: false,
    },
    feature: "ar",
  },

  // ---------- System ----------
  {
    name: "reset_all",
    title: "Reset everything",
    command: "system.reset_all",
    description:
      "Reset the whole RoboDoc system for a fresh start: instruments back on the tray, arm home, scan closed, " +
      "overlay hidden and the action log cleared. Use for 'reset all', 'reset everything', 'start over', " +
      "'new case', 'reset the demo'. For only the robot, use reset_robot.",
    inputSchema: NO_ARGS,
    confirmation: card(
      "Reset everything",
      [{ type: "text", text: "Instruments return to the tray, the arm goes home, the scan closes and the action log is cleared.", variant: "body" }],
      "Reset everything",
      "danger",
    ),
  },
];

/** Tools enabled for this run. Set ROBODOC_AR=0 to hide the AR overlay tool. */
export function enabledTools(env = process.env) {
  return TOOLS.filter((tool) => !(tool.feature === "ar" && env.ROBODOC_AR === "0"));
}
