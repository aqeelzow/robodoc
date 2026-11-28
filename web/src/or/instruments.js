import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { trolley } from "./room.js";
import { drapeHeight } from "./patient.js";
import {
  INSTRUMENT_NAMES,
  LABELS,
  TRAY,
  COLORS,
  HANDOFF_POINT,
  slotX,
} from "./constants.js";

const GRIP_H = 0.015; // instrument origin (grip point) height above tray top; matches the arm's grip height

function silver() {
  return new THREE.MeshStandardMaterial({
    color: COLORS.metal,
    metalness: 0.9,
    roughness: 0.3,
    emissive: COLORS.highlight,
    emissiveIntensity: 0,
  });
}

function box(m, w, h, d, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z);
  o.castShadow = true;
  return o;
}

// cylinder with its axis along z
function cylZ(m, r, len, x = 0, y = 0, z = 0, r2 = r) {
  const geo = new THREE.CylinderGeometry(r2, r, len, 12);
  geo.rotateX(Math.PI / 2);
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  return o;
}

// ring lying flat (in the XZ plane)
function ring(m, r, tube, x, z) {
  const o = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 20), m);
  o.rotation.x = Math.PI / 2;
  o.position.set(x, 0, z);
  o.castShadow = true;
  return o;
}

// group pivoting at (0,0,pz), rotated about y
function pivot(pz, angle) {
  const g = new THREE.Group();
  g.position.z = pz;
  g.rotation.y = angle;
  return g;
}

const builders = {
  scalpel(m, g) {
    g.add(box(m, 0.014, 0.012, 0.1, 0, 0, 0.04));
    g.add(box(m, 0.008, 0.004, 0.035, 0, 0, -0.025));
    g.add(box(m, 0.003, 0.003, 0.03, 0, -0.001, -0.058));
    g.add(box(m, 0.015, 0.013, 0.01, 0, 0, -0.005)); // collar
  },
  forceps(m, g) {
    for (const s of [-1, 1]) {
      const p = pivot(0.09, s * 0.06);
      p.add(box(m, 0.007, 0.004, 0.18, 0, 0, -0.09));
      p.add(box(m, 0.007, 0.004, 0.025, 0, 0, -0.17)); // tip
      g.add(p);
    }
    g.add(box(m, 0.02, 0.006, 0.014, 0, 0, 0.09));
  },
  scissors(m, g) {
    for (const s of [-1, 1]) {
      const p = pivot(0, s * 0.1);
      p.add(box(m, 0.008, 0.004, 0.17, 0, 0, 0));
      g.add(p);
      g.add(ring(m, 0.014, 0.003, s * 0.0235, 0.1));
    }
    g.add(cylZ(m, 0.006, 0.008, 0, 0, 0));
  },
  needle_driver(m, g) {
    for (const s of [-1, 1]) {
      const p = pivot(-0.03, s * 0.07);
      p.add(box(m, 0.007, 0.005, 0.12, 0, 0, 0.06));
      g.add(p);
      g.add(ring(m, 0.012, 0.0025, s * 0.0185, 0.108));
    }
    g.add(box(m, 0.016, 0.008, 0.05, 0, 0, -0.06)); // short stout jaws
    g.add(box(m, 0.012, 0.01, 0.012, 0, 0, -0.03));
  },
  hemostat(m, g) {
    for (const s of [-1, 1]) {
      const p = pivot(-0.01, s * 0.08);
      p.add(box(m, 0.007, 0.005, 0.1, 0, 0, 0.05));
      g.add(p);
      g.add(ring(m, 0.015, 0.003, s * 0.0275, 0.115));
    }
    // curved, serrated jaws
    for (const s of [-1, 1]) {
      const j1 = pivot(-0.01, s * 0.02);
      j1.add(box(m, 0.005, 0.006, 0.045, 0, 0, -0.0225));
      const j2 = pivot(-0.045, s * -0.12);
      j2.add(box(m, 0.005, 0.006, 0.04, 0, 0, -0.02));
      j1.add(j2);
      g.add(j1);
    }
    // ratchet teeth
    for (let i = 0; i < 5; i++) g.add(box(m, 0.02, 0.003, 0.004, 0, 0.004, 0.06 + i * 0.008));
  },
  retractor(m, g) {
    g.add(box(m, 0.012, 0.006, 0.14, 0, 0, 0.01));
    g.add(box(m, 0.05, 0.006, 0.016, 0, 0, -0.065)); // L foot
    g.add(box(m, 0.006, 0.022, 0.016, 0.025, 0.008, -0.065)); // lip
    g.add(box(m, 0.006, 0.022, 0.016, -0.025, 0.008, -0.065));
    g.add(box(m, 0.022, 0.008, 0.02, 0, 0, 0.08)); // grip
  },
  suction(m, g) {
    g.add(cylZ(m, 0.005, 0.12, 0, 0, -0.02));
    const tip = pivot(-0.08, 0.4);
    tip.add(cylZ(m, 0.005, 0.07, 0, 0, -0.035));
    tip.add(cylZ(m, 0.008, 0.01, 0, 0, -0.07));
    g.add(tip);
    g.add(box(m, 0.02, 0.016, 0.07, 0, 0, 0.07)); // handle
    g.add(cylZ(m, 0.004, 0.03, 0, 0.004, 0.115));
  },
};

function makeLabel(text, lift) {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText =
    "background:rgba(20,30,36,0.82);color:#fff;font:600 10px/1 system-ui,sans-serif;" +
    "padding:3px 7px;border-radius:999px;white-space:nowrap;pointer-events:none;" +
    "border:1px solid rgba(255,255,255,0.18);";
  const label = new CSS2DObject(el);
  label.position.set(0, lift, 0);
  return label;
}

export function createInstruments(scene) {
  const tray = new THREE.Group();
  const top = TRAY.center.y;
  const { rbox, mat, glassMat, add, PALETTE } = trolley;
  const white = mat(PALETTE.white, { roughness: 0.4 });
  const darkMat = mat(0xb4c2c8, { roughness: 0.5 });
  const dark = mat(PALETTE.dark);
  const width = TRAY.slotCount * TRAY.slotSpacing + 0.06;
  const cx = TRAY.center.x, cz = TRAY.center.z, D = TRAY.depth;

  // glass top shelf: surface at TRAY.center.y, slots unchanged
  add(tray, rbox(width, 0.016, D, 0.006), glassMat(), cx, top - 0.008, cz, false);
  const fr = 0.014;
  add(tray, rbox(width + 0.02, 0.03, fr, 0.006), white, cx, top - 0.015, cz - D / 2 - fr / 2 + 0.004);
  add(tray, rbox(width + 0.02, 0.03, fr, 0.006), white, cx, top - 0.015, cz + D / 2 + fr / 2 - 0.004);
  add(tray, rbox(fr, 0.03, D, 0.006), white, cx - width / 2 - fr / 2 + 0.004, top - 0.015, cz);
  add(tray, rbox(fr, 0.03, D, 0.006), white, cx + width / 2 + fr / 2 - 0.004, top - 0.015, cz);
  for (let i = 0; i <= TRAY.slotCount; i++) {
    const x = cx + (i - TRAY.slotCount / 2) * TRAY.slotSpacing;
    tray.add(box(darkMat, 0.003, 0.003, D - 0.04, x, top + 0.0015, cz));
  }
  // lower glass shelf + frame
  const shelfY = 0.38;
  add(tray, rbox(width, 0.014, D, 0.006), glassMat(), cx, shelfY, cz, false);
  add(tray, rbox(width + 0.02, 0.025, D + 0.02, 0.008), white, cx, shelfY - 0.02, cz);
  // four white legs with casters, base runners
  const legH = top - 0.1;
  const lx = width / 2 - 0.005, lz = D / 2 - 0.005;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      add(tray, rbox(0.028, legH, 0.028, 0.012), white, cx + sx * lx, 0.1 + legH / 2 - 0.02, cz + sz * lz);
      add(tray, rbox(0.05, 0.03, 0.05, 0.012), dark, cx + sx * lx, 0.05, cz + sz * lz, false);
    }
    add(tray, rbox(0.03, 0.025, D + 0.08, 0.01), white, cx + sx * lx, 0.075, cz);
  }
  scene.add(tray);

  const meshes = {};
  const materials = {};
  INSTRUMENT_NAMES.forEach((name, idx) => {
    const g = new THREE.Group();
    g.name = name;
    const m = silver(); // one material instance per instrument
    materials[name] = m;
    // build into an inner body, then drop it so its lowest point sits on the tray
    // top while the group origin (grip point) stays GRIP_H above it
    const body = new THREE.Group();
    builders[name](m, body);
    body.updateMatrixWorld(true);
    const minY = new THREE.Box3().setFromObject(body).min.y;
    body.position.y = -(GRIP_H + minY);
    g.add(body);
    g.add(makeLabel(LABELS[name] || name, 0.06 + (idx % 2) * 0.035));
    meshes[name] = g;
    scene.add(g);
  });

  function slotPosition(i) {
    return new THREE.Vector3(slotX(i), TRAY.center.y + GRIP_H, TRAY.center.z);
  }

  // instruments with the surgeon, oldest first: the last one is in the right
  // hand, the one before in the left, any others rest on the drape
  const withSurgeon = [];
  const handQ = new THREE.Quaternion();
  const REST_X = [0.26, 0.34, 0.42, 0.5];
  const REST_Z = 0.25;
  const _p = new THREE.Vector3();

  function setWorld(obj, pos, quat) {
    scene.attach(obj); // detach from any parent (e.g. the gripper), keep it in the scene
    obj.scale.set(1, 1, 1);
    obj.position.copy(pos);
    obj.quaternion.copy(quat);
  }
  // The surgeon is static, so the hand anchor's world transform is used directly
  // (instruments stay scene children, which keeps index.js's glide working).
  function layoutSurgeon() {
    const handR = scene.getObjectByName("surgeonHandR");
    const handL = scene.getObjectByName("surgeonHandL");
    const n = withSurgeon.length;
    withSurgeon.forEach((nm, i) => {
      const obj = meshes[nm];
      const fromEnd = n - 1 - i; // 0 = newest
      const hand = fromEnd === 0 ? handR : fromEnd === 1 ? handL : null;
      if (hand) {
        hand.updateWorldMatrix(true, false);
        hand.getWorldPosition(_p);
        hand.getWorldQuaternion(handQ);
        setWorld(obj, _p, handQ);
      } else if (handR || handL) {
        const x = REST_X[Math.min(fromEnd - 2, REST_X.length - 1)];
        _p.set(x, drapeHeight(x, REST_Z) + GRIP_H + 0.004, REST_Z);
        handQ.setFromEuler(new THREE.Euler(0, 0.35 * (fromEnd - 2), 0)); // laid flat, tip toward the field
        setWorld(obj, _p, handQ);
      } else {
        const spread = (INSTRUMENT_NAMES.indexOf(nm) - (TRAY.slotCount - 1) / 2) * 0.05;
        _p.set(HANDOFF_POINT.x + spread, HANDOFF_POINT.y, HANDOFF_POINT.z);
        setWorld(obj, _p, handQ.identity());
      }
    });
  }

  function place(name, location, slot) {
    const obj = meshes[name];
    if (!obj || location === "moving") return;
    const wasWith = withSurgeon.indexOf(name);
    if (location === "surgeon") {
      if (wasWith >= 0 && obj.parent === scene) return; // already with the surgeon: idempotent
      if (wasWith >= 0) withSurgeon.splice(wasWith, 1); // was re-grabbed by the gripper: newest again
      withSurgeon.push(name);
      layoutSurgeon();
      return;
    }
    // tray: leave the surgeon list and reflow the rest
    scene.attach(obj);
    obj.scale.set(1, 1, 1);
    obj.rotation.set(0, 0, 0);
    const idx = Number.isInteger(slot) ? slot : Math.max(0, INSTRUMENT_NAMES.indexOf(name));
    obj.position.copy(slotPosition(idx));
    if (wasWith >= 0) {
      withSurgeon.splice(wasWith, 1);
      layoutSurgeon();
    }
  }

  function setHighlight(name, on) {
    const m = materials[name];
    if (!m) return;
    m.emissiveIntensity = on ? 1.2 : 0;
  }

  INSTRUMENT_NAMES.forEach((name, i) => place(name, "tray", i));

  return { tray, meshes, slotPosition, place, setHighlight };
}
