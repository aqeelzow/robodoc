// Shared layout for the 3D OR. Every module positions things from here so the
// arm, tray, table and surgeon line up. Units are meters, Y is up, floor is y=0.
//
// Top-down view (x right, z toward camera):
//
//            tray (Mayo stand)        z = -1.15
//      robot base                     (0.9, 0, -0.5)
//   [head ===== OR table ===== feet]  table centered at x=0, z=0, long axis = x
//            surgeon                  z = +0.75
//
// Module contracts (who owns what):
//   scene.js       createStage(containerEl) -> {
//                    scene, camera, renderer, controls,
//                    onFrame(cb(dtSeconds)),     // called every frame before render
//                    handoffMarker,              // Object3D at HANDOFF_POINT, has setActive(bool)
//                    dispose()
//                  }
//                  Owns render loop, ResizeObserver sizing, CSS2DRenderer (labels),
//                  room, table, patient, surgical light, surgeon figure, handoff marker.
//   instruments.js createInstruments(scene) -> {
//                    tray,                       // Group
//                    meshes,                     // { [name]: Object3D }, origin = grip point
//                    slotPosition(i) -> Vector3, // world point where instrument i rests
//                    place(name, location, slot),// location: "tray" | "surgeon" | "moving"
//                    setHighlight(name, on)
//                  }
//   arm.js         createArm(scene) -> {
//                    root, gripper,              // gripper = Object3D at fingertip center
//                    tweenTo(poseOrAngles, ms) -> Promise,
//                    setGrip(closed, ms) -> Promise,
//                    freeze(), snapHome(), update(dt),
//                    setStatus("idle" | "busy" | "stopped"),
//                    poseFor(name, slot?) -> angles
//                  }
//   index.js       createOR(containerEl, manifest) -> { update(state) }
//                  Composes the above, diffs state, runs tasks, POSTs /api/robot/complete.

export const INSTRUMENT_NAMES = [
  "scalpel",
  "forceps",
  "scissors",
  "needle_driver",
  "hemostat",
  "retractor",
  "suction",
];

export const LABELS = {
  scalpel: "Scalpel",
  forceps: "Forceps",
  scissors: "Scissors",
  needle_driver: "Needle driver",
  hemostat: "Hemostat",
  retractor: "Retractor",
  suction: "Suction",
};

export const TABLE = {
  center: { x: 0, z: 0 },
  topY: 0.9,
  length: 2.0, // along x; head at -x, feet at +x
  width: 0.7, // along z
};

export const PATIENT = {
  headX: -0.85,
  feetX: 0.85,
  abdomenX: 0.05, // AR overlay centers here
  topY: 1.12, // top of the drape over the abdomen
};

export const TRAY = {
  center: { x: 0.9, y: 0.95, z: -1.15 }, // y = top surface of the tray
  slotCount: 7,
  slotSpacing: 0.09, // along x
  depth: 0.28, // along z
};

export function slotX(i) {
  return TRAY.center.x + (i - (TRAY.slotCount - 1) / 2) * TRAY.slotSpacing;
}

export const ROBOT = {
  base: { x: 0.9, y: 0, z: -0.5 },
};

export const SURGEON = {
  position: { x: 0.3, y: 0, z: 0.75 }, // feet
};

export const HANDOFF_POINT = { x: 0.3, y: 1.2, z: 0.45 };

export const CAMERA = {
  position: { x: 2.6, y: 2.3, z: 2.4 },
  target: { x: 0.4, y: 0.95, z: -0.3 },
  fov: 45,
};

export const COLORS = {
  floor: 0xc9d6d3,
  wall: 0xdfe9e8,
  table: 0x8a959c,
  drape: 0x5fa8a0,
  patientSkin: 0xd9b8a0,
  metal: 0xc8ced3,
  scrubs: 0x3f7f9e,
  handoff: 0x4ee0c8,
  statusIdle: 0x33d17a,
  statusBusy: 0xf5a623,
  statusStopped: 0xff3b30,
  highlight: 0x4ee0c8,
  arOverlay: 0x38e1ff,
};

export const ANIM = {
  totalMs: 3000, // keep hand/return under ~3s; server auto-completes at 6s
};
