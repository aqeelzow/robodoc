import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { TABLE } from "./constants.js";

// Stylized cutaway OR: thick cream walls (back at -z, left at -x), brown tile
// floor, doors, window, ceiling boom light, IV stand, anesthesia cart and the
// operating table furniture. Nothing here sits in the tray / robot / handoff
// area. Inner wall faces stay at z = -2.8 and x = -3.25 (monitor.js relies on it).

export const PALETTE = {
  wall: 0xf0e4cc,
  wallCap: 0xb8a483,
  baseboard: 0xd9c8a6,
  tileA: 0x7b5b45,
  tileB: 0x6f503c,
  tileC: 0x86654d,
  grout: 0x9b7c64,
  slab: 0x4f3a2b,
  wood: 0xd9a04e,
  woodDark: 0xb87a2c,
  white: 0xf6f7f7,
  mint: 0x7fd6cf,
  teal: 0x4fb9b3,
  chrome: 0xc3cbd0,
  dark: 0x2a3036,
  glass: 0xd5e8ee,
  frame: 0x8d949a,
};

const geoCache = new Map();
function rbox(w, h, d, r = 0.02) {
  const k = `r${w}|${h}|${d}|${r}`;
  let g = geoCache.get(k);
  if (!g) {
    g = new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
    geoCache.set(k, g);
  }
  return g;
}
function cyl(r, h, seg = 16, r2 = r) {
  const k = `c${r}|${h}|${seg}|${r2}`;
  let g = geoCache.get(k);
  if (!g) {
    g = new THREE.CylinderGeometry(r2, r, h, seg);
    geoCache.set(k, g);
  }
  return g;
}
function sph(r) {
  const k = `s${r}`;
  let g = geoCache.get(k);
  if (!g) {
    g = new THREE.SphereGeometry(r, 14, 10);
    geoCache.set(k, g);
  }
  return g;
}
const matCache = new Map();
function mat(color, opts = {}) {
  const k = color + JSON.stringify(opts);
  let m = matCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.05, ...opts });
    matCache.set(k, m);
  }
  return m;
}
const glassMat = () =>
  mat(PALETTE.glass, { transparent: true, opacity: 0.55, roughness: 0.15, depthWrite: false });

function add(parent, geo, material, x = 0, y = 0, z = 0, cast = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

// capsule-ish rod between two points
function rod(parent, a, b, r, material, cast = true) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(cyl(r, len, 10), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = cast;
  parent.add(m);
  return m;
}

function tileTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const ctx = c.getContext("2d");
  const cols = [PALETTE.tileA, PALETTE.tileB, PALETTE.tileC, PALETTE.tileB];
  const n = 4;
  const s = 512 / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const col = cols[(i * 3 + j * 5 + ((i * j) % 3)) % cols.length];
      ctx.fillStyle = "#" + col.toString(16).padStart(6, "0");
      ctx.fillRect(i * s, j * s, s, s);
    }
  }
  ctx.strokeStyle = "#" + PALETTE.grout.toString(16);
  ctx.lineWidth = 3;
  for (let i = 0; i <= n; i++) {
    ctx.beginPath();
    ctx.moveTo(i * s, 0);
    ctx.lineTo(i * s, 512);
    ctx.moveTo(0, i * s);
    ctx.lineTo(512, i * s);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function buildShell(scene) {
  const T = 0.12;
  const H = 3.2;
  const x0 = -3.25, x1 = 4.25, z0 = -2.8, z1 = 3.2;
  const wallM = mat(PALETTE.wall, { roughness: 0.9 });
  const capM = mat(PALETTE.wallCap, { roughness: 0.8 });
  const baseM = mat(PALETTE.baseboard, { roughness: 0.8 });

  // floor + slab (tile texture 2 m per repeat)
  const tex = tileTexture();
  tex.repeat.set((x1 - x0) / 2, (z1 - z0) / 2);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(x1 - x0, z1 - z0),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
  floor.receiveShadow = true;
  scene.add(floor);
  const slab = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 + 2 * T, 0.14, z1 - z0 + 2 * T), mat(PALETTE.slab));
  slab.position.set((x0 + x1) / 2 - T / 2, -0.071, (z0 + z1) / 2 - T / 2);
  slab.receiveShadow = true;
  scene.add(slab);

  // back wall (inner face z = z0) and left wall (inner face x = x0), with thickness
  const backW = x1 - x0 + T;
  const back = new THREE.Mesh(new THREE.BoxGeometry(backW, H, T), wallM);
  back.position.set(x0 - T + backW / 2, H / 2, z0 - T / 2);
  const leftL = z1 - z0;
  const left = new THREE.Mesh(new THREE.BoxGeometry(T, H, leftL), wallM);
  left.position.set(x0 - T / 2, H / 2, z0 + leftL / 2);
  const backCap = new THREE.Mesh(new THREE.BoxGeometry(backW, 0.05, T), capM);
  backCap.position.set(back.position.x, H + 0.025, back.position.z);
  const leftCap = new THREE.Mesh(new THREE.BoxGeometry(T, 0.05, leftL), capM);
  leftCap.position.set(left.position.x, H + 0.025, left.position.z);
  const bb = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.1, 0.02), baseM);
  bb.position.set((x0 + x1) / 2, 0.05, z0 + 0.01);
  const lb = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.1, leftL), baseM);
  lb.position.set(x0 + 0.01, 0.05, z0 + leftL / 2);
  for (const m of [back, left, bb, lb]) {
    m.receiveShadow = true;
    scene.add(m);
  }
  scene.add(backCap, leftCap);
  return { x0, x1, z0, z1 };
}

// door built facing local +z, origin at floor center of the opening
function buildDoor(w, h, double) {
  const g = new THREE.Group();
  const wood = mat(PALETTE.wood);
  const dark = mat(PALETTE.woodDark);
  const f = 0.07;
  add(g, rbox(f, h + f, 0.09, 0.015), dark, -w / 2 - f / 2, h / 2, 0);
  add(g, rbox(f, h + f, 0.09, 0.015), dark, w / 2 + f / 2, h / 2, 0);
  add(g, rbox(w + 2 * f, f, 0.09, 0.015), dark, 0, h + f / 2, 0);
  const n = double ? 2 : 1;
  const lw = w / n - 0.012;
  for (let i = 0; i < n; i++) {
    const cx = -w / 2 + (i + 0.5) * (w / n);
    add(g, rbox(lw, h, 0.05, 0.015), wood, cx, h / 2, 0);
    if (double) {
      add(g, rbox(lw * 0.68, h * 0.4, 0.012, 0.01), glassMat(), cx, h * 0.68, 0.027, false);
      add(g, rbox(lw * 0.68, h * 0.28, 0.012, 0.01), dark, cx, h * 0.3, 0.027, false);
    } else {
      add(g, rbox(lw * 0.7, h * 0.3, 0.012, 0.01), dark, cx, h * 0.62, 0.027, false);
    }
    const hx = double ? cx + (i === 0 ? 1 : -1) * (lw / 2 - 0.05) : cx + lw / 2 - 0.08;
    add(g, rbox(0.025, 0.14, 0.03, 0.01), mat(PALETTE.white), hx, h * 0.48, 0.04, false);
  }
  return g;
}

function buildWindow(w, h) {
  const g = new THREE.Group();
  const frame = mat(PALETTE.frame, { roughness: 0.5 });
  const t = 0.08;
  add(g, rbox(w + 2 * t, t, 0.1, 0.02), frame, 0, h + t / 2, 0);
  add(g, rbox(w + 2 * t, t, 0.1, 0.02), frame, 0, -t / 2, 0);
  add(g, rbox(t, h + 2 * t, 0.1, 0.02), frame, -w / 2 - t / 2, h / 2, 0);
  add(g, rbox(t, h + 2 * t, 0.1, 0.02), frame, w / 2 + t / 2, h / 2, 0);
  add(g, rbox(w, h, 0.02, 0.01), mat(0xbfd3da, { transparent: true, opacity: 0.8, roughness: 0.1, metalness: 0.1 }), 0, h / 2, 0.0, false);
  add(g, rbox(0.03, h, 0.05, 0.01), frame, 0, h / 2, 0.01, false);
  add(g, rbox(w + 0.14, 0.04, 0.16, 0.015), mat(PALETTE.white), 0, -t - 0.02, 0.03, false); // sill
  return g;
}

function buildLightBoom(scene, lightY) {
  const chrome = mat(PALETTE.chrome, { metalness: 0.4, roughness: 0.35 });
  const white = mat(PALETTE.white, { roughness: 0.4 });
  const g = new THREE.Group();
  const post = new THREE.Vector3(-0.7, 0, -0.55);
  const armY = 2.98;
  add(g, cyl(0.045, 0.7, 16), white, post.x, 3.55, post.z, false);
  add(g, sph(0.07), white, post.x, armY, post.z, false);
  const a = new THREE.Vector3(post.x, armY, post.z);
  const b = new THREE.Vector3(0, armY, 0);
  rod(g, a, b, 0.032, white, false);
  add(g, sph(0.06), white, 0, armY, 0, false);
  add(g, cyl(0.02, armY - lightY, 10), chrome, 0, (armY + lightY) / 2, 0, false);
  // big round lamp head: flattened dome + glowing face + rim
  const lamp = new THREE.Mesh(sph(0.36), mat(PALETTE.white, { roughness: 0.35 }));
  lamp.scale.set(1, 0.16, 1);
  lamp.position.set(0, lightY + 0.02, 0);
  g.add(lamp);
  const face = new THREE.Mesh(
    new THREE.CylinderGeometry(0.31, 0.31, 0.02, 32),
    mat(0xfdfefe, { emissive: 0xfff6e0, emissiveIntensity: 0.9, roughness: 0.3 })
  );
  face.position.set(0, lightY - 0.035, 0);
  g.add(face);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.018, 8, 40), mat(PALETTE.teal));
  rim.rotation.x = Math.PI / 2;
  rim.position.set(0, lightY - 0.01, 0);
  g.add(rim);
  add(g, rbox(0.1, 0.04, 0.1, 0.02), mat(PALETTE.mint), 0, lightY + 0.09, 0, false);
  scene.add(g);
}

function caster(parent, x, z, r = 0.03) {
  add(parent, cyl(r, 0.04, 10), mat(PALETTE.dark), x, r, z, false).rotation.z = Math.PI / 2;
}

function buildIVStand(scene, x, z) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const white = mat(PALETTE.white, { roughness: 0.4 });
  const up = new THREE.Vector3(0, 1, 0);
  const capsule = new THREE.CapsuleGeometry(0.014, 0.26, 4, 8);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const leg = new THREE.Mesh(capsule, white);
    leg.position.set(d.x * 0.15, 0.06, d.z * 0.15);
    leg.quaternion.setFromUnitVectors(up, d);
    leg.castShadow = true;
    g.add(leg);
    add(g, sph(0.028), mat(PALETTE.dark), d.x * 0.3, 0.028, d.z * 0.3, false);
  }
  add(g, cyl(0.03, 0.08, 14), white, 0, 0.07, 0);
  add(g, cyl(0.013, 1.9, 10), white, 0, 1.0, 0);
  add(g, cyl(0.025, 0.08, 12), white, 0, 1.38, 0); // height knob
  // crossbar (along z) with two bags
  const bar = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.42, 4, 8), white);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(0, 1.93, 0);
  g.add(bar);
  const bagM = mat(0xe9f4f7, { transparent: true, opacity: 0.7, roughness: 0.15, depthWrite: false });
  const fluidM = mat(0x9fdbe6, { transparent: true, opacity: 0.8, roughness: 0.2, depthWrite: false });
  for (const s of [-1, 1]) {
    add(g, cyl(0.004, 0.06, 6), white, 0, 1.9, s * 0.21, false);
    add(g, rbox(0.04, 0.2, 0.12, 0.02), bagM, 0, 1.78, s * 0.21, false);
    add(g, rbox(0.036, 0.11, 0.1, 0.02), fluidM, 0, 1.74, s * 0.21, false);
  }
  // drip tube looping down from one bag
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.02, 1.66, -0.21),
    new THREE.Vector3(0.06, 1.3, -0.12),
    new THREE.Vector3(0.1, 0.85, 0.05),
    new THREE.Vector3(0.06, 0.55, 0.05),
  ]);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.006, 5), mat(0x23282c));
  g.add(tube);
  scene.add(g);
}

function buildAnesthesiaCart(scene, x, z, yaw) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yaw;
  const white = mat(PALETTE.white, { roughness: 0.4 });
  const teal = mat(PALETTE.teal, { roughness: 0.4 });
  const dark = mat(PALETTE.dark);
  add(g, rbox(0.52, 0.06, 0.44, 0.025), teal, 0, 0.1, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) caster(g, sx * 0.21, sz * 0.17);
  add(g, rbox(0.46, 0.5, 0.4, 0.03), white, 0, 0.4, 0);
  add(g, rbox(0.4, 0.13, 0.03, 0.015), teal, 0, 0.5, 0.2); // drawer front
  add(g, rbox(0.4, 0.13, 0.03, 0.015), teal, 0, 0.34, 0.2);
  add(g, rbox(0.1, 0.04, 0.02, 0.01), white, 0, 0.5, 0.225, false);
  add(g, rbox(0.52, 0.3, 0.42, 0.04), white, 0, 0.8, 0);
  add(g, rbox(0.56, 0.035, 0.46, 0.015), teal, 0, 0.97, 0);
  // knobs on the front of the upper unit
  const knobM = mat(PALETTE.teal);
  for (let i = 0; i < 4; i++) {
    const k = add(g, cyl(0.025, 0.03, 12), i % 2 ? white : knobM, -0.15 + i * 0.1, 0.84, 0.225, false);
    k.rotation.x = Math.PI / 2;
  }
  add(g, rbox(0.34, 0.08, 0.02, 0.01), dark, 0, 0.72, 0.215, false);
  // monitor on a short post
  add(g, cyl(0.02, 0.22, 10), white, 0.1, 1.09, -0.05, false);
  const mon = new THREE.Group();
  mon.position.set(0.1, 1.3, -0.05);
  mon.rotation.x = -0.1;
  add(mon, rbox(0.4, 0.28, 0.05, 0.02), white, 0, 0, 0);
  const screen = add(mon, new THREE.PlaneGeometry(0.36, 0.18), mat(0x0f2a30, { emissive: 0x2fd6b8, emissiveIntensity: 0.55, roughness: 0.3 }), 0, 0, 0.027, false);
  screen.name = "anesthesiaScreen"; // vitals.js finds it by name
  g.add(mon);
  // canister + tubing
  add(g, cyl(0.06, 0.28, 16), glassMat(), 0.32, 0.5, 0.05, false);
  add(g, cyl(0.045, 0.14, 16), mat(0x9fdbe6, { transparent: true, opacity: 0.8 }), 0.32, 0.43, 0.05, false);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.1, 0.9, 0.24),
    new THREE.Vector3(-0.3, 0.9, 0.4),
    new THREE.Vector3(-0.38, 0.6, 0.3),
    new THREE.Vector3(-0.3, 0.45, 0.2),
  ]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.012, 6), dark));
  // top-shelf device
  add(g, rbox(0.3, 0.06, 0.2, 0.02), mat(0xdfe5e8), -0.08, 1.0, 0.0);
  scene.add(g);
}

// Operating-table furniture: padded 3-section top (same footprint, top at TABLE.topY),
// white chassis, column and base on casters.
export function buildTableFurniture(parent) {
  const white = mat(PALETTE.white, { roughness: 0.4 });
  const pad = mat(0x5db7b0, { roughness: 0.65 }); // deeper than PALETTE.mint so blue drapes and skin stand out
  const L = TABLE.length, W = TABLE.width, cx = TABLE.center.x, cz = TABLE.center.z;
  const padT = 0.08;
  const lens = [0.64, 0.7, 0.64];
  const gap = (L - lens.reduce((a, b) => a + b, 0)) / 2;
  let x = cx - L / 2;
  for (const l of lens) {
    add(parent, rbox(l, padT, W, 0.035), pad, x + l / 2, TABLE.topY - padT / 2, cz);
    x += l + gap;
  }
  add(parent, rbox(L - 0.1, 0.05, W * 0.7, 0.02), white, cx, TABLE.topY - padT - 0.025, cz);
  add(parent, rbox(0.2, TABLE.topY - 0.26, 0.2, 0.05), white, cx, 0.13 + (TABLE.topY - 0.26) / 2 + 0.05, cz);
  add(parent, rbox(1.1, 0.1, 0.46, 0.045), white, cx, 0.1, cz);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) caster(parent, cx + sx * 0.46, cz + sz * 0.17, 0.04);
}

export function buildRoom(scene, { lightY = 2.7 } = {}) {
  const b = buildShell(scene);

  // doors / window / sign
  const dbl = buildDoor(1.3, 2.05, true);
  dbl.rotation.y = Math.PI / 2;
  dbl.position.set(b.x0 + 0.03, 0, 0.3);
  scene.add(dbl);
  const single = buildDoor(0.95, 2.05, false);
  single.position.set(3.4, 0, b.z0 + 0.03);
  scene.add(single);
  const sign = new THREE.Group();
  add(sign, rbox(0.22, 0.08, 0.02, 0.01), mat(PALETTE.white), 0, 0, 0, false);
  add(sign, rbox(0.14, 0.012, 0.005, 0.004), mat(PALETTE.teal), 0, 0, 0.012, false);
  sign.position.set(3.4, 1.55, b.z0 + 0.14);
  scene.add(sign);
  const win = buildWindow(1.8, 1.2);
  win.position.set(1.75, 1.2, b.z0 + 0.04);
  scene.add(win);

  buildLightBoom(scene, lightY);
  buildIVStand(scene, -2.55, 1.35);
  buildAnesthesiaCart(scene, -1.75, -1.0, Math.PI / 4);
  return {};
}

// glass-shelf instrument trolley frame pieces (used by instruments.js)
export const trolley = { rbox, mat, glassMat, add, PALETTE };
