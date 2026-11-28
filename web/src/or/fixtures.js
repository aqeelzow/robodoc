// Test/dev state fixtures for the operating room scene.
// Base state mirrors shared/fixtures/state.json (SPEC.md 4.3), written inline so no JSON import is needed.

const INSTRUMENT_NAMES = [
  "scalpel",
  "forceps",
  "scissors",
  "needle_driver",
  "hemostat",
  "retractor",
  "suction",
];

function baseState() {
  return {
    patient: { id: "p1", name: "Jordan Rivera", age: 58, procedure: "Laparoscopic cholecystectomy" },
    robot: {
      status: "idle",
      pose: "home",
      currentTask: null,
      queue: [],
    },
    instruments: {
      scalpel:       { location: "tray", slot: 0 },
      forceps:       { location: "tray", slot: 1 },
      scissors:      { location: "tray", slot: 2 },
      needle_driver: { location: "tray", slot: 3 },
      hemostat:      { location: "tray", slot: 4 },
      retractor:     { location: "tray", slot: 5 },
      suction:       { location: "tray", slot: 6 },
    },
    viewer: {
      studyId: null,
      sliceIndex: 0,
      zoom: 1,
      pan: { x: 0, y: 0 },
      window: "default",
    },
    ar: {
      overlayVisible: false,
      view: "room",
      panels: { steps: true, scan: true, diagram: true },
    },
    procedure: { stepIndex: 0 },
    log: [
      {
        id: "l_1",
        ts: 1764343200000,
        source: "voice",
        type: "robot.hand_instrument",
        args: { instrument: "scalpel" },
        ok: true,
        message: "Handing scalpel to surgeon.",
      },
    ],
  };
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// Recursively merges src into target. Plain objects merge; everything else replaces.
function deepMerge(target, src) {
  for (const key of Object.keys(src)) {
    const v = src[key];
    if (isPlainObject(v) && isPlainObject(target[key])) {
      deepMerge(target[key], v);
    } else {
      target[key] = clone(v);
    }
  }
  return target;
}

export function makeState(overrides) {
  const state = baseState();
  if (overrides) deepMerge(state, overrides);
  return state;
}

export function idleState() {
  const state = makeState();
  INSTRUMENT_NAMES.forEach((name, i) => {
    state.instruments[name] = { location: "tray", slot: i };
  });
  state.robot.status = "idle";
  state.robot.currentTask = null;
  return state;
}

export function handState(instrument, taskId) {
  return makeState({
    robot: {
      status: "busy",
      currentTask: { id: taskId, action: "hand", instrument, startedAt: Date.now() },
    },
    instruments: { [instrument]: { location: "moving" } },
  });
}

export function atSurgeonState(instrument) {
  return makeState({
    robot: { status: "idle", currentTask: null },
    instruments: { [instrument]: { location: "surgeon" } },
  });
}

export function returnState(instrument, taskId) {
  return makeState({
    robot: {
      status: "busy",
      currentTask: { id: taskId, action: "return", instrument, startedAt: Date.now() },
    },
    instruments: { [instrument]: { location: "moving" } },
  });
}

export function stoppedState(fromState) {
  const state = clone(fromState);
  state.robot.status = "stopped";
  state.robot.currentTask = null;
  return state;
}

export function resetState() {
  return idleState();
}
