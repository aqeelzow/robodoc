import * as THREE from "three";
import { ROBOT, TRAY, HANDOFF_POINT, COLORS, slotX } from "./constants.js";

// Arm geometry (meters). Shoulder pivot sits on top of the base column; the two
// links are long enough to reach the far handoff point (~1.18 m from the
// shoulder) without fully straightening, and short slots (~0.66 m) still bend
// comfortably. The gripper always points straight down at every pose.
const SHOULDER_Y = 1.0; // shoulder pivot height above the floor
const L1 = 0.65; // shoulder -> elbow
const L2 = 0.65; // elbow -> wrist
const GRIP = 0.12; // wrist pivot -> fingertip center (gripper point)
const GRIP_Y = 0.015; // fingertip height above the tray top when gripping
const ABOVE = 0.15; // extra lift for the "above_slot" poses
const FINGER_OPEN = 0.03; // finger half-gap (local z)
const FINGER_CLOSED = 0.011;

const JOINTS = ["yaw", "shoulder", "elbow", "wrist"];

function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// Planar 2-link solve for a world fingertip target, gripper pointing down.
function solve(target, yawNear) {
  const dx = target.x - ROBOT.base.x;
  const dz = target.z - ROBOT.base.z;
  let yaw = Math.atan2(-dz, dx); // yaw group: local +x -> world (cos, 0, -sin)
  // unwrap toward yawNear so tweens take the short way round
  while (yaw - yawNear > Math.PI) yaw -= Math.PI * 2;
  while (yaw - yawNear < -Math.PI) yaw += Math.PI * 2;
  const r = Math.hypot(dx, dz);
  const h = target.y + GRIP - SHOULDER_Y; // wrist point is GRIP above the tip
  let d = Math.hypot(r, h);
  d = Math.min(d, L1 + L2 - 1e-4);
  const c = (d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2);
  const elbow = -Math.acos(Math.max(-1, Math.min(1, c))); // elbow-up
  const shoulder = Math.atan2(h, r) + Math.atan2(L2 * Math.sin(-elbow), L1 + L2 * Math.cos(elbow));
  const wrist = -Math.PI / 2 - shoulder - elbow;
  return { yaw, shoulder, elbow, wrist };
}

function buildPoses() {
  const slotYaw = Math.PI / 2; // tray is straight "behind" the base (-z)
  const poses = {
    home: { yaw: 2.6, shoulder: 1.45, elbow: -2.4, wrist: 0 },
    handoff: solve(HANDOFF_POINT, slotYaw + 1.5),
  };
  poses.home.wrist = -Math.PI / 2 - poses.home.shoulder - poses.home.elbow;
  for (let i = 0; i < TRAY.slotCount; i++) {
    const grip = { x: slotX(i), y: TRAY.center.y + GRIP_Y, z: TRAY.center.z };
    const above = { ...grip, y: grip.y + ABOVE };
    poses[`grip_slot_${i}`] = solve(grip, slotYaw);
    poses[`above_slot_${i}`] = solve(above, slotYaw);
  }
  return poses;
}

function cancelled() {
  const e = new Error("arm motion cancelled");
  e.cancelled = true;
  return e;
}

export function createArm(scene) {
  const poses = buildPoses();

  const metal = new THREE.MeshStandardMaterial({ color: 0xe9eef1, metalness: 0.35, roughness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x4a555d, metalness: 0.6, roughness: 0.45 });
  const accent = new THREE.MeshStandardMaterial({ color: COLORS.metal, metalness: 0.8, roughness: 0.3 });
  const lightMat = new THREE.MeshStandardMaterial({
    color: COLORS.statusIdle,
    emissive: COLORS.statusIdle,
    emissiveIntensity: 1.6,
  });

  const shadow = (m) => {
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // Joint housing: a short cylinder whose axis is the joint's rotation axis (local z).
  const housing = (r, len, mat = dark) => {
    const m = shadow(new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), mat));
    m.rotation.x = Math.PI / 2;
    return m;
  };
  // Link along local +x.
  const link = (r, len, mat = metal) => {
    const m = shadow(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.85, r, len, 16), mat));
    m.rotation.z = -Math.PI / 2;
    m.position.x = len / 2;
    return m;
  };

  const root = new THREE.Group();
  root.name = "robotArm";
  root.position.set(ROBOT.base.x, ROBOT.base.y, ROBOT.base.z);

  // Base: foot plate + column up to the shoulder.
  const foot = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.23, 0.06, 28), dark));
  foot.position.y = 0.03;
  root.add(foot);
  const colH = SHOULDER_Y - 0.12;
  const column = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, colH, 24), metal));
  column.position.y = 0.06 + colH / 2;
  root.add(column);
  const light = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), lightMat);
  light.position.set(0, 0.11, 0);
  root.add(light);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.012, 8, 32), lightMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.2;
  root.add(ring);

  // Shoulder yaw (turntable)
  const yawJ = new THREE.Group();
  yawJ.position.y = SHOULDER_Y;
  root.add(yawJ);
  const turret = shadow(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.12, 24), dark));
  turret.position.y = -0.06;
  yawJ.add(turret);

  // Shoulder pitch -> upper arm
  const shoulderJ = new THREE.Group();
  yawJ.add(shoulderJ);
  shoulderJ.add(housing(0.07, 0.16));
  shoulderJ.add(link(0.045, L1));

  // Elbow -> forearm
  const elbowJ = new THREE.Group();
  elbowJ.position.x = L1;
  shoulderJ.add(elbowJ);
  elbowJ.add(housing(0.055, 0.13));
  elbowJ.add(link(0.035, L2));

  // Wrist -> gripper
  const wristJ = new THREE.Group();
  wristJ.position.x = L2;
  elbowJ.add(wristJ);
  wristJ.add(housing(0.04, 0.1));
  const palm = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.085), accent));
  palm.position.x = 0.03;
  wristJ.add(palm);
  const fingerGeo = new THREE.BoxGeometry(0.075, 0.02, 0.01);
  const fingerA = shadow(new THREE.Mesh(fingerGeo, accent));
  const fingerB = shadow(new THREE.Mesh(fingerGeo, accent));
  fingerA.position.set(0.09, 0, FINGER_OPEN);
  fingerB.position.set(0.09, 0, -FINGER_OPEN);
  wristJ.add(fingerA, fingerB);

  const gripper = new THREE.Object3D();
  gripper.name = "gripper";
  gripper.position.x = GRIP;
  wristJ.add(gripper);

  scene.add(root);

  // ---- state ----
  const angles = { ...poses.home };
  let grip = FINGER_OPEN;
  let motion = null; // { from, to, t, dur, resolve, reject }
  let gripMotion = null; // { from, to, t, dur, resolve, reject }

  function apply() {
    yawJ.rotation.y = angles.yaw;
    shoulderJ.rotation.z = angles.shoulder;
    elbowJ.rotation.z = angles.elbow;
    wristJ.rotation.z = angles.wrist;
    fingerA.position.z = grip;
    fingerB.position.z = -grip;
  }
  apply();

  function poseFor(name, slot) {
    let key = name;
    if ((name === "above_slot" || name === "grip_slot") && slot != null) key = `${name}_${slot}`;
    const p = poses[key];
    if (!p) throw new Error(`unknown arm pose: ${key}`);
    return { ...p };
  }

  function settle(m, ok) {
    if (!m) return;
    if (ok) m.resolve(true);
    else m.reject(cancelled());
  }

  function makePromise(store) {
    let resolve, reject;
    const p = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    p.catch(() => {}); // a cancellation nobody awaits must not surface as unhandled
    store.resolve = resolve;
    store.reject = reject;
    return p;
  }

  function tweenTo(poseOrAngles, ms = 600) {
    const target = typeof poseOrAngles === "string" ? poseFor(poseOrAngles) : { ...angles, ...poseOrAngles };
    settle(motion, false);
    motion = null;
    const m = { from: { ...angles }, to: target, t: 0, dur: Math.max(0, ms) / 1000 };
    const p = makePromise(m);
    if (m.dur === 0) {
      Object.assign(angles, target);
      apply();
      m.resolve(true);
      return p;
    }
    motion = m;
    return p;
  }

  function setGrip(closed, ms = 200) {
    settle(gripMotion, false);
    gripMotion = null;
    const to = closed ? FINGER_CLOSED : FINGER_OPEN;
    const g = { from: grip, to, t: 0, dur: Math.max(0, ms) / 1000 };
    const p = makePromise(g);
    if (g.dur === 0) {
      grip = to;
      apply();
      g.resolve(true);
      return p;
    }
    gripMotion = g;
    return p;
  }

  function update(dt) {
    if (motion) {
      const m = motion;
      m.t = Math.min(1, m.t + dt / m.dur);
      const k = ease(m.t);
      for (const j of JOINTS) angles[j] = m.from[j] + (m.to[j] - m.from[j]) * k;
      if (m.t >= 1) {
        motion = null;
        m.resolve(true);
      }
    }
    if (gripMotion) {
      const g = gripMotion;
      g.t = Math.min(1, g.t + dt / g.dur);
      grip = g.from + (g.to - g.from) * ease(g.t);
      if (g.t >= 1) {
        gripMotion = null;
        g.resolve(true);
      }
    }
    apply();
  }

  function freeze() {
    const m = motion;
    const g = gripMotion;
    motion = null;
    gripMotion = null;
    settle(m, false);
    settle(g, false);
  }

  function snapHome() {
    freeze();
    Object.assign(angles, poses.home);
    grip = FINGER_OPEN;
    apply();
  }

  function setStatus(status) {
    const c =
      status === "stopped" ? COLORS.statusStopped : status === "busy" ? COLORS.statusBusy : COLORS.statusIdle;
    lightMat.color.setHex(c);
    lightMat.emissive.setHex(c);
  }

  return { root, gripper, tweenTo, setGrip, freeze, snapHome, update, setStatus, poseFor };
}
