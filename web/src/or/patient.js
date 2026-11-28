import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { TABLE, PATIENT, COLORS } from "./constants.js";

// Stylized supine patient: head at -x, feet at +x, face up. The patient's right
// side is +z (the surgeon's side). Drapes cover everything except a rectangular
// window over the right upper abdomen, where the open surgical field sits.
//
// Field layout (world, meters). Window center F = (abdomenX, _, 0.08):
//   drape top   y = PATIENT.topY (1.12)      drape window 0.34 x 0.26
//   skin ring   top y = 1.11 (iodine)        incision opening 0.26 x 0.18
//   organ tops  y ~ 1.07-1.084 (sunk 2-3cm)
// From the surgeon (+z, ~48 deg down) the near edge of the opening hides about
// 3-4cm of the near side, so duct/artery/gallbladder sit toward the far side.

const TY = TABLE.topY;
const DRAPE_TOP = PATIENT.topY;
const F = { x: PATIENT.abdomenX, z: 0.08 };
const RING_TOP = 1.11;
const WIN = { w: 0.34, d: 0.26 }; // drape window (x by z)
const OPEN = { w: 0.26, d: 0.18 }; // incision opening (x by z)

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const SKIN = COLORS.patientSkin;
const SKIN_PALE = 0xa9b6c4;
const IODINE = 0xd9822b;
const IODINE_PALE = 0xb6a28c;

function std(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...o });
}
// moist organ look: roughness ~0.35 + slight clearcoat
function moist(color, o = {}) {
  return new THREE.MeshPhysicalMaterial({
    color, roughness: 0.35, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.25, ...o,
  });
}

const unitSphere = new THREE.SphereGeometry(1, 28, 18);

function shade(m) {
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
function ell(material, rx, ry, rz, x, y, z) {
  const m = new THREE.Mesh(unitSphere, material);
  m.scale.set(rx, ry, rz);
  m.position.set(x, y, z);
  return shade(m);
}
function at(m, x, y, z) {
  m.position.set(x, y, z);
  return shade(m);
}
// capsule from point a to point b
function limb(material, r, a, b, segs = 12) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const len = d.length();
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 5, segs), material);
  m.position.lerpVectors(A, B, 0.5);
  m.quaternion.setFromUnitVectors(Y_AXIS, d.normalize());
  return shade(m);
}
function tubeMesh(curve, r, material, segs = 24) {
  return shade(new THREE.Mesh(new THREE.TubeGeometry(curve, segs, r, 8, false), material));
}
function rbox(w, h, d, r, material, x, y, z) {
  const rr = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
  return at(new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, rr), material), x, y, z);
}

// rounded rectangle into a Path/Shape (shape y = -world z)
function rrect(path, x0, y0, x1, y1, r) {
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r);
  path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1);
  path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r);
  path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
}
// extrude an XZ outline (with an optional XZ hole) upward from y=0 by `depth`
function slabGeometry(outer, hole, depth, bevel) {
  const s = new THREE.Shape();
  rrect(s, outer.x0, -outer.z1, outer.x1, -outer.z0, outer.r);
  if (hole) {
    const h = new THREE.Path();
    rrect(h, hole.x0, -hole.z1, hole.x1, -hole.z0, hole.r);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  g.rotateX(-Math.PI / 2);
  return g;
}

// ---------- drape surface ----------
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const T_PTS = [[-0.4, 0.92], [-0.36, 1.0], [-0.3, 1.065], [-0.22, DRAPE_TOP], [0.45, DRAPE_TOP], [0.58, 1.03], [0.7, 1.0], [0.88, 0.93]];
function topAt(x) {
  if (x <= T_PTS[0][0]) return T_PTS[0][1];
  for (let i = 1; i < T_PTS.length; i++) {
    if (x <= T_PTS[i][0]) {
      const [x0, y0] = T_PTS[i - 1];
      const [x1, y1] = T_PTS[i];
      return y0 + (y1 - y0) * sstep(x0, x1, x);
    }
  }
  return T_PTS[T_PTS.length - 1][1];
}
const chestWeight = (x) => 1 - sstep(-0.34, -0.2, x);
// drape surface height at world (x, z); `fold` adds the cloth ripples
export function drapeHeight(x, z, fold = false) {
  const az = Math.abs(z);
  const chestMix = chestWeight(x);
  const legMix = sstep(0.45, 0.6, x);
  const T = TY + (topAt(x) - TY) * (1 - 0.18 * legMix * Math.exp(-((z / 0.045) ** 2)));
  const hw = 0.22 - 0.06 * chestMix - 0.09 * legMix;
  const zEnd = 0.35 - 0.09 * chestMix;
  const edgeY = TY + 0.025 * (1 - chestMix);
  const hangY = TY - 0.1;
  if (az <= hw) return T;
  if (az <= zEnd) {
    const u = (az - hw) / (zEnd - hw);
    const c = 0.5 * (1 + Math.cos(Math.PI * u));
    const r = fold ? 0.005 * Math.sin(x * 40) * Math.sin(Math.PI * u) : 0;
    return edgeY + (T - edgeY) * c + r;
  }
  const k = sstep(0, 1, (az - zEnd) / 0.04);
  const r = fold ? 0.008 * Math.sin(x * 40) * k : 0;
  return edgeY - (edgeY - hangY) * k + r;
}
function buildDrapeGeometry() {
  const X0 = -0.4, X1 = 0.88, ZM = 0.41;
  const wx0 = F.x - WIN.w / 2, wx1 = F.x + WIN.w / 2;
  const wz0 = F.z - WIN.d / 2, wz1 = F.z + WIN.d / 2;
  const line = (a, b, step) => {
    const out = [];
    for (let v = a; v <= b + 1e-9; v += step) out.push(Math.round(v * 1e4) / 1e4);
    return out;
  };
  const uniq = (arr) => [...new Set(arr.map((v) => Math.round(v * 1e4) / 1e4))].sort((p, q) => p - q);
  const xs = uniq([...line(X0, X1, 0.02), wx0, wx1]);
  const zs = uniq([...line(-ZM, ZM, 0.01), wz0, wz1]);
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  const light = new THREE.Color(0x2f6db0), dark = new THREE.Color(0x214a80), c = new THREE.Color();
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const k = i * nz + j;
      const y = drapeHeight(xs[i], zs[j], true);
      pos[k * 3] = xs[i]; pos[k * 3 + 1] = y; pos[k * 3 + 2] = zs[j];
      c.copy(dark).lerp(light, sstep(TY - 0.02, TY + 0.2, y));
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
  }
  const idx = [];
  for (let i = 0; i < nx - 1; i++) {
    for (let j = 0; j < nz - 1; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
      if (cx > wx0 && cx < wx1 && cz > wz0 && cz < wz1) continue; // surgical window
      const a = i * nz + j, b = (i + 1) * nz + j, d = i * nz + j + 1, e = (i + 1) * nz + j + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createPatient(scene) {
  const root = new THREE.Group();
  root.name = "patient";
  scene.add(root);

  // ---------- materials (shared; one set of materials per raycast target) ----------
  const skinFace = std(SKIN, { roughness: 0.6 });
  const skinBody = std(SKIN, { roughness: 0.6 });
  const iodine = std(IODINE, { roughness: 0.5 });
  const wound = moist(0xc2584f);
  const drape = std(0x3a78bd, { roughness: 0.95, side: THREE.DoubleSide }); // screen cloth
  const drapeBody = std(0xffffff, { roughness: 0.95, side: THREE.DoubleSide, vertexColors: true });
  const metalBody = std(0xc7cfd4, { metalness: 0.4, roughness: 0.3 });
  const tubeMat = std(0xdcf0f2, { roughness: 0.25, transparent: true, opacity: 0.85 });
  const capMat = std(0x5bb7c0, { roughness: 0.85, side: THREE.DoubleSide });
  const darkMat = std(0x3a2a26, { roughness: 0.6 });
  const lipMat = std(0xc47a73, { roughness: 0.5 });
  const pillowMat = std(0xe9eff0, { roughness: 0.9 });
  const boardMat = std(0xb9c7cc, { roughness: 0.6 });
  const liverMat = moist(0x7d3024);
  const gbMat = moist(0x2f9a80, { clearcoat: 0.9, clearcoatRoughness: 0.15, roughness: 0.3 });
  const ductMat = moist(0xd6cf86);
  const arteryMat = moist(0xc4161c);
  const clampMat = std(0xc7cfd4, { metalness: 0.4, roughness: 0.3 });
  const clipMat = std(0x6a5cff, { roughness: 0.4 });
  const bowelMat = moist(0xe8a1a0);
  const floorMat = std(0x5a1f1c, { roughness: 0.5 });
  const retractorMat = std(0xdfe6ea, { metalness: 0.4, roughness: 0.28 });
  const bloodMat = moist(0xb3141a, { roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
  const poolMat = new THREE.MeshPhysicalMaterial({
    color: 0x6e0b10, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
    transparent: true, opacity: 0, depthWrite: false,
  });

  // ---------- target bookkeeping ----------
  const hl = {}; // key -> Set of materials (for hover highlight)
  const mats = (o) => (Array.isArray(o.material) ? o.material : [o.material]);
  function tag(obj, key) {
    obj.traverse((o) => {
      if (!o.isMesh || o.userData.target) return;
      o.userData.target = key;
      (hl[key] ||= new Set());
      for (const m of mats(o)) hl[key].add(m);
    });
  }
  // group whose origin is `pos`; children given in world coords get re-based
  function group(name, pos, children) {
    const g = new THREE.Group();
    g.name = name;
    g.position.copy(pos);
    for (const c of children) {
      c.position.sub(pos);
      g.add(c);
    }
    return g;
  }
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  // ---------- breathing groups ----------
  const chest = new THREE.Group(); // scaled in y about the table surface
  chest.position.y = TY;
  const abd = new THREE.Group(); // lifted a few mm
  root.add(chest, abd);

  // ---------- table-level pieces ----------
  // pillow
  root.add(rbox(0.3, 0.05, 0.26, 0.02, pillowMat, -0.76, TY + 0.025, 0));
  // arm boards (+ arms, palms up) at both sides; each arm is an L: upper arm out,
  // forearm along the board toward the feet, so everything stays inside z = +-0.35
  for (const s of [-1, 1]) {
    root.add(rbox(0.34, 0.025, 0.17, 0.008, boardMat, -0.38, TY + 0.0125, s * 0.265));
    root.add(limb(skinBody, 0.04, [-0.47, 0.96, s * 0.14], [-0.47, 0.96, s * 0.3]));
    root.add(ell(skinBody, 0.04, 0.04, 0.04, -0.47, 0.96, s * 0.3));
    root.add(limb(skinBody, 0.032, [-0.47, 0.955, s * 0.3], [-0.29, 0.955, s * 0.3]));
    root.add(ell(skinBody, 0.05, 0.014, 0.034, -0.235, 0.948, s * 0.3)); // palm up
    root.add(limb(skinBody, 0.009, [-0.25, 0.952, s * 0.33], [-0.2, 0.952, s * 0.345], 8)); // thumb
    for (let i = 0; i < 3; i++) {
      const fz = s * (0.285 + i * 0.016);
      root.add(limb(skinBody, 0.007, [-0.205, 0.948, fz], [-0.17, 0.948, fz], 6));
    }
  }
  // neck + shoulders (skin) in front of the chest drape
  root.add(limb(skinBody, 0.045, [-0.63, 0.99, 0], [-0.56, 0.99, 0]));
  root.add(limb(skinBody, 0.058, [-0.53, 0.97, -0.17], [-0.53, 0.97, 0.17]));

  // ---------- drapes ----------
  // body-following drape: a heightfield sheet (low rounded contour over chest,
  // abdomen and legs, sagging at the sides and hanging over the table edge)
  // with the surgical window left open. Vertices near the chest breathe.
  const drapeGeo = buildDrapeGeometry();
  const drapePos = drapeGeo.getAttribute("position");
  const drapeBaseY = Float32Array.from(drapePos.array.filter((_, i) => i % 3 === 1));
  const drapeChestW = new Float32Array(drapePos.count);
  for (let i = 0; i < drapePos.count; i++) drapeChestW[i] = chestWeight(drapePos.getX(i));
  const drapeMesh = shade(new THREE.Mesh(drapeGeo, drapeBody));
  abd.add(drapeMesh);

  // iodine skin ring (window skin) with the incision opening in the middle
  const ring = new THREE.Mesh(
    slabGeometry(
      { x0: F.x - WIN.w / 2 - 0.006, x1: F.x + WIN.w / 2 + 0.006, z0: F.z - WIN.d / 2 - 0.006, z1: F.z + WIN.d / 2 + 0.006, r: 0.004 },
      { x0: F.x - OPEN.w / 2, x1: F.x + OPEN.w / 2, z0: F.z - OPEN.d / 2, z1: F.z + OPEN.d / 2, r: 0.04 },
      0.02, 0
    ),
    [iodine, wound]
  );
  ring.position.y = RING_TOP - 0.02;
  shade(ring);

  // ---------- the open surgical field ----------
  const fieldMeshes = [];
  fieldMeshes.push(ring);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(WIN.w, 0.02, WIN.d), floorMat);
  fieldMeshes.push(at(floor, F.x, 1.01, F.z));

  // liver: two lobes, large reddish-brown
  const lobes = [
    { dx: -0.05, dz: -0.03, rx: 0.095, ry: 0.043, rz: 0.065, yaw: 0.25, y: 1.032 },
    { dx: -0.095, dz: 0.012, rx: 0.05, ry: 0.034, rz: 0.04, yaw: -0.2, y: 1.034 },
  ];
  const liverY = (wx, wz) => {
    let best = -Infinity;
    for (const l of lobes) {
      const px = wx - (F.x + l.dx);
      const pz = wz - (F.z + l.dz);
      const c = Math.cos(l.yaw);
      const s = Math.sin(l.yaw);
      const lx = px * c - pz * s;
      const lz = px * s + pz * c;
      const h = 1 - (lx / l.rx) ** 2 - (lz / l.rz) ** 2;
      if (h > 0) best = Math.max(best, l.y + l.ry * Math.sqrt(h));
    }
    return best;
  };
  const liverParts = lobes.map((l) => {
    const m = ell(liverMat, l.rx, l.ry, l.rz, F.x + l.dx, l.y, F.z + l.dz);
    m.rotation.y = l.yaw;
    return m;
  });
  const liverC = V(F.x - 0.06, 1.05, F.z - 0.02);
  const liverG = group("liver", liverC, liverParts);

  // gallbladder: green-teal pear lying under the liver edge (neck toward -x)
  const gbPts = [];
  const prof = [[0.0, 0.0], [0.006, 0.0], [0.008, 0.012], [0.014, 0.03], [0.021, 0.055], [0.022, 0.07], [0.018, 0.086], [0.009, 0.094], [0.0, 0.096]];
  for (const [r, y] of prof) gbPts.push(new THREE.Vector2(r, y));
  const gbMesh = shade(new THREE.Mesh(new THREE.LatheGeometry(gbPts, 20), gbMat));
  gbMesh.rotation.z = -Math.PI / 2; // lathe +y -> +x
  const gbPivot = new THREE.Group();
  gbPivot.add(gbMesh);
  gbPivot.rotation.y = -0.13; // fundus drifts toward +z
  const gbNeck = V(F.x - 0.056, 1.062, F.z + 0.012);
  gbPivot.position.copy(gbNeck);
  const gbC = V(F.x - 0.01, 1.062, F.z + 0.02);
  const gbG = new THREE.Group();
  gbG.name = "gallbladder";
  gbG.position.copy(gbC);
  gbPivot.position.sub(gbC);
  gbG.add(gbPivot);

  // cystic duct: thin tube from the gallbladder neck toward -x along the free edge
  const ductCurve = new THREE.CatmullRomCurve3([
    V(F.x - 0.052, 1.066, F.z + 0.014),
    V(F.x - 0.075, 1.072, F.z + 0.03),
    V(F.x - 0.1, 1.07, F.z + 0.037),
    V(F.x - 0.122, 1.063, F.z + 0.028),
  ]);
  const ductMesh = tubeMesh(ductCurve, 0.0058, ductMat, 20);
  const ductC = ductCurve.getPointAt(0.5);
  const ductG = group("cysticDuct", ductC.clone(), [ductMesh]);
  // duct clip: ring around the duct
  const clipT = ductCurve.getTangentAt(0.5);
  const clip = new THREE.Group();
  {
    const ringM = shade(new THREE.Mesh(new THREE.TorusGeometry(0.0085, 0.0024, 8, 16), clipMat));
    const latch = shade(new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.007, 0.006), clipMat));
    latch.position.set(0, 0.0095, 0);
    clip.add(ringM, latch);
    clip.quaternion.setFromUnitVectors(Z_AXIS, clipT);
    clip.position.copy(ductC).sub(ductC); // at group origin
    clip.visible = false;
    clip.traverse((o) => o.isMesh && o.layers.disable(0));
  }
  ductG.add(clip);

  // cystic artery: thin red tube running over the liver edge into the gallbladder neck
  const aPts = [];
  const aXZ = [[-0.1, -0.026], [-0.082, -0.008], [-0.065, 0.004], [-0.048, 0.014], [-0.036, 0.02]];
  for (const [dx, dz] of aXZ) {
    const wx = F.x + dx;
    const wz = F.z + dz;
    aPts.push(V(wx, Math.max(liverY(wx, wz), 1.066) + 0.004, wz));
  }
  const arteryCurve = new THREE.CatmullRomCurve3(aPts);
  const arteryMesh = tubeMesh(arteryCurve, 0.0055, arteryMat, 20);
  const arteryC = arteryCurve.getPointAt(0.5);
  const arteryG = group("cysticArtery", arteryC.clone(), [arteryMesh]);
  // hemostat on the artery (jaws across the artery, handles toward the surgeon)
  const clamp = new THREE.Group();
  {
    for (const sx of [-1, 1]) {
      clamp.add(limb(clampMat, 0.0022, [sx * 0.002, 0.0, -0.008], [sx * -0.001, 0.003, 0.02], 6));
      clamp.add(limb(clampMat, 0.0022, [sx * -0.001, 0.003, 0.02], [sx * 0.012, 0.022, 0.055], 6));
      const r = shade(new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0017, 6, 14), clampMat));
      r.position.set(sx * 0.013, 0.024, 0.062);
      r.rotation.x = Math.PI / 2 - 0.5;
      clamp.add(r);
    }
    clamp.add(ell(clampMat, 0.004, 0.004, 0.004, 0, 0.003, 0.02));
    clamp.visible = false;
    clamp.traverse((o) => o.isMesh && o.layers.disable(0));
  }
  arteryG.add(clamp);

  // bleeding point: pulsing blob, instanced spurt particles, glossy pool
  const bleedP = arteryCurve.getPointAt(0.78);
  const bleedG = new THREE.Group();
  bleedG.name = "bleed";
  bleedG.position.copy(bleedP);
  const blob = shade(new THREE.Mesh(unitSphere, bloodMat));
  blob.scale.setScalar(0.0065);
  blob.visible = false;
  blob.layers.disable(0);
  const POOL_Y = 1.088 - bleedP.y; // local
  const pool = new THREE.Mesh(unitSphere, poolMat);
  pool.position.set(-0.004, POOL_Y, 0.004);
  pool.receiveShadow = true;
  pool.visible = false;
  pool.layers.disable(0);
  const NP = 40;
  const spurt = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 5), bloodMat, NP);
  spurt.frustumCulled = false;
  spurt.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.08);
  spurt.boundingBox = null;
  bleedG.add(pool, spurt, blob);

  // bowel loops (pink) beyond the gallbladder fundus
  const bowelParts = [];
  const torus = (dx, dz, R) => {
    const t = shade(new THREE.Mesh(new THREE.TorusGeometry(R, 0.012, 10, 22), bowelMat));
    t.rotation.x = Math.PI / 2;
    t.position.set(F.x + dx, 1.052, F.z + dz);
    return t;
  };
  bowelParts.push(torus(0.075, -0.034, 0.022));
  bowelParts.push(torus(0.085, 0.03, 0.02));
  bowelParts.push(limb(bowelMat, 0.0125, [F.x + 0.05, 1.05, F.z - 0.062], [F.x + 0.1, 1.054, F.z - 0.005], 10));
  bowelParts.push(limb(bowelMat, 0.0115, [F.x + 0.1, 1.054, F.z - 0.005], [F.x + 0.06, 1.05, F.z + 0.058], 10));
  bowelParts.push(ell(bowelMat, 0.02, 0.012, 0.016, F.x + 0.05, 1.046, F.z + 0.004));

  // retained-instrument anchor: among the loops, partly hidden
  const retainedAnchor = new THREE.Object3D();
  retainedAnchor.name = "retainedAnchor";
  retainedAnchor.position.set(F.x + 0.078, 1.056, F.z - 0.002);
  retainedAnchor.rotation.y = 0.5;

  // retractors: blade at each x end of the opening, handle laid over the drape
  const retractorParts = [];
  for (const s of [-1, 1]) {
    const bx = F.x + s * (OPEN.w / 2 - 0.004);
    retractorParts.push(at(new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.05, 0.075), retractorMat), bx, RING_TOP - 0.028, F.z));
    retractorParts.push(at(new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.075), retractorMat), bx + s * 0.004, RING_TOP - 0.002, F.z));
    retractorParts.push(limb(retractorMat, 0.0055, [bx + s * 0.004, RING_TOP + 0.018, F.z], [bx + s * 0.1, RING_TOP + 0.021, F.z], 8));
    retractorParts.push(ell(retractorMat, 0.011, 0.011, 0.011, bx + s * 0.105, RING_TOP + 0.021, F.z));
  }

  // organs ride 1.2cm higher than modeled so the room camera (low angle) still sees into the opening
  for (const o of [liverG, gbG, ductG, arteryG, bleedG, retainedAnchor, ...bowelParts]) o.position.y += 0.012;
  const fieldC = V(F.x, 1.06, F.z);
  const fieldG = group("surgicalField", fieldC, [
    ...fieldMeshes, liverG, gbG, ductG, arteryG, bleedG, ...bowelParts, ...retractorParts,
    retainedAnchor,
  ]);
  // liverG/gbG/... already carry absolute-centered positions; group() rebased them
  abd.add(fieldG);

  // ---------- head / face / airway ----------
  const HC = { x: -0.735, y: 1.04 };
  const HR = { x: 0.109, y: 0.095, z: 0.082 };
  const headY = (dx, dz) => HC.y + HR.y * Math.sqrt(Math.max(0.001, 1 - (dx / HR.x) ** 2 - (dz / HR.z) ** 2));
  const faceParts = [];
  faceParts.push(ell(skinFace, HR.x, HR.y, HR.z, HC.x, HC.y, 0)); // cranium
  faceParts.push(ell(skinFace, 0.05, 0.045, 0.06, HC.x + 0.06, HC.y - 0.03, 0)); // jaw
  // surgical cap over the -x half
  const cap = shade(new THREE.Mesh(new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, 1.2), capMat));
  cap.scale.set(HR.y * 1.07, HR.x * 1.07, HR.z * 1.07);
  cap.rotation.z = Math.PI / 2; // pole to -x
  cap.position.set(HC.x, HC.y, 0);
  faceParts.push(cap);
  // nose, eyes (closed), lips, ears
  faceParts.push(ell(skinFace, 0.021, 0.017, 0.011, HC.x + 0.025, headY(0.025, 0) + 0.003, 0));
  for (const s of [-1, 1]) {
    const ez = s * 0.032;
    const ex = HC.x + 0.0;
    faceParts.push(ell(skinFace, 0.015, 0.007, 0.012, ex, headY(0.0, ez) - 0.002, ez)); // lid
    faceParts.push(ell(darkMat, 0.012, 0.0015, 0.0025, ex + 0.003, headY(0.0, ez) + 0.004, ez)); // lash line
    faceParts.push(ell(skinFace, 0.012, 0.016, 0.008, HC.x + 0.012, HC.y, s * (HR.z - 0.002))); // ear
  }
  faceParts.push(ell(lipMat, 0.012, 0.006, 0.024, HC.x + 0.07, headY(0.07, 0) - 0.003, 0));
  // ET tube: bite block at the mouth, then a thin curve to the anesthesia cart
  const mouth = V(HC.x + 0.068, headY(0.068, 0) + 0.001, 0);
  const etCurve = new THREE.CatmullRomCurve3([
    mouth,
    V(mouth.x - 0.025, mouth.y + 0.035, -0.012),
    V(-0.82, 1.19, -0.1),
    V(-1.0, 1.17, -0.25),
    V(-1.25, 1.12, -0.5),
    V(-1.46, 1.05, -0.74),
    V(-1.62, 1.0, -0.9),
  ]);
  faceParts.push(tubeMesh(etCurve, 0.0075, tubeMat, 40));
  const block = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 12), pillowMat));
  block.position.copy(mouth);
  block.rotation.z = Math.PI / 2;
  block.position.y += 0.008;
  faceParts.push(block);
  const conn = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.0095, 0.0095, 0.03, 10), clampMat));
  conn.position.copy(etCurve.getPointAt(0.97));
  conn.quaternion.setFromUnitVectors(Y_AXIS, etCurve.getTangentAt(0.97));
  faceParts.push(conn);
  const faceG = group("face", V(HC.x, HC.y, 0), faceParts);
  root.add(faceG);

  // ether screen: a drape frame between head and field; the cloth is a short
  // valance so the face stays visible from the room camera
  {
    const SX = -0.6;
    for (const s of [-1, 1]) {
      root.add(limb(metalBody, 0.008, [SX, TY, s * 0.33], [SX, 1.34, s * 0.33], 8));
      root.add(ell(metalBody, 0.016, 0.01, 0.016, SX, TY + 0.005, s * 0.33));
    }
    root.add(limb(metalBody, 0.007, [SX, 1.34, -0.33], [SX, 1.34, 0.33], 8));
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.1), drape);
    cloth.rotation.y = Math.PI / 2;
    root.add(at(cloth, SX, 1.29, 0));
  }

  // ---------- targets ----------
  // children first (specific keys win), then the enclosing groups
  tag(liverG, "liver");
  tag(gbG, "gallbladder");
  tag(ductG, "cysticDuct");
  tag(arteryG, "cysticArtery");
  tag(bleedG, "bleed");
  tag(fieldG, "field");
  tag(faceG, "face");
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = o.userData.target !== "bleed" || o === blob;
      o.receiveShadow = true;
    }
  });
  spurt.castShadow = false;
  spurt.receiveShadow = false;
  pool.castShadow = false;
  const targets = {
    field: fieldG,
    bleed: bleedG,
    cysticArtery: arteryG,
    cysticDuct: ductG,
    gallbladder: gbG,
    liver: liverG,
    face: faceG,
  };

  // ---------- pallor ----------
  const pale = new THREE.Color(SKIN_PALE);
  const skinBase = new THREE.Color(SKIN);
  const iodPale = new THREE.Color(IODINE_PALE);
  const iodBase = new THREE.Color(IODINE);

  // ---------- state ----------
  let bleedLevel = 0;
  let poolV = 0; // 0..1
  let suction = 0; // seconds remaining
  let clamped = false;
  let ductClipped = false;
  let rpm = 14;
  let pallor = 0;
  let bphase = 0;
  let beat = 0;
  let spawnAcc = 0;
  const parts = [];
  for (let i = 0; i < NP; i++) parts.push({ on: false, age: 0, life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: 0.0033 });
  const dummy = new THREE.Object3D();
  function hideAllParticles() {
    dummy.position.set(0, 0, 0);
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    for (let i = 0; i < NP; i++) {
      parts[i].on = false;
      spurt.setMatrixAt(i, dummy.matrix);
    }
    spurt.instanceMatrix.needsUpdate = true;
  }
  hideAllParticles();

  const setOn = (o, on) => {
    o.visible = on;
    o.traverse((c) => {
      if (c.isMesh) on ? c.layers.enable(0) : c.layers.disable(0);
    });
  };

  function applyPallor() {
    skinFace.color.copy(skinBase).lerp(pale, pallor);
    skinBody.color.copy(skinBase).lerp(pale, pallor);
    iodine.color.copy(iodBase).lerp(iodPale, pallor * 0.8);
  }

  const api = {
    root,
    targets,
    retainedAnchor,
    setBleeding(level) {
      bleedLevel = Math.max(0, Math.min(1, Number(level) || 0));
    },
    setSuctioned() {
      suction = 1;
    },
    setClamped(on) {
      clamped = !!on;
      setOn(clamp, clamped);
    },
    setDuctClipped(on) {
      ductClipped = !!on;
      setOn(clip, ductClipped);
    },
    setBreathing(r) {
      rpm = Math.max(0, Number(r) || 0);
    },
    setPallor(p) {
      pallor = Math.max(0, Math.min(1, Number(p) || 0));
      applyPallor();
    },
    setHighlight(key, on) {
      const set = hl[key];
      if (!set) return;
      for (const m of set) {
        if (!m.emissive) continue;
        m.emissive.setHex(on ? 0x22d3ee : 0x000000);
        m.emissiveIntensity = on ? 0.55 : 0;
      }
    },
    reset() {
      bleedLevel = 0;
      poolV = 0;
      suction = 0;
      clamped = false;
      ductClipped = false;
      rpm = 14;
      pallor = 0;
      spawnAcc = 0;
      setOn(clamp, false);
      setOn(clip, false);
      applyPallor();
      for (const k of Object.keys(hl)) api.setHighlight(k, false);
      hideAllParticles();
      setOn(pool, false);
      setOn(blob, false);
      poolMat.opacity = 0;
    },
    tick(dt) {
      dt = Math.min(Math.max(dt || 0, 0), 0.1);
      // breathing
      bphase += (dt * rpm) / 60;
      const b = 0.5 - 0.5 * Math.cos(bphase * Math.PI * 2);
      chest.scale.y = 1 + 0.045 * b;
      for (let i = 0; i < drapePos.count; i++) {
        const y0 = drapeBaseY[i];
        drapePos.setY(i, y0 + (y0 - TY) * 0.045 * b * drapeChestW[i]);
      }
      drapePos.needsUpdate = true;
      abd.position.y = 0.004 * b;

      // bleeding / pool
      beat = (beat + dt) % 1.2;
      const bleeding = bleedLevel > 0 && !clamped;
      if (suction > 0) {
        suction = Math.max(0, suction - dt);
        poolV = Math.max(0, poolV - dt);
      }
      if (bleeding && poolV < bleedLevel) poolV = Math.min(bleedLevel, poolV + 0.3 * bleedLevel * dt);
      const poolOn = poolV > 0.01;
      if (poolOn !== pool.visible) setOn(pool, poolOn);
      if (poolOn) {
        const r = 0.012 + 0.05 * poolV;
        pool.scale.set(r * 1.25, 0.0035, r);
        poolMat.opacity = 0.35 + 0.6 * poolV;
      }
      if (bleeding !== blob.visible) setOn(blob, bleeding);

      // spurt: pulse in the first 0.35s of each 1.2s beat
      const env = beat < 0.35 ? 1 - beat / 0.35 : 0;
      if (bleeding) {
        blob.scale.setScalar(0.0065 * (1 + 0.5 * env));
        if (env > 0) {
          spawnAcc += dt * 120 * bleedLevel * env;
          while (spawnAcc >= 1) {
            spawnAcc -= 1;
            const p = parts.find((q) => !q.on);
            if (!p) break;
            const sp = 0.4 + 0.3 * bleedLevel;
            p.on = true;
            p.age = 0;
            p.life = 0.5;
            p.r = 0.0028 + 0.0012 * Math.random();
            p.p.set(0, 0.003, 0);
            p.v.set((Math.random() - 0.5) * 0.12, sp * (0.75 + 0.5 * Math.random()), 0.04 + Math.random() * 0.1);
          }
        }
      } else {
        spawnAcc = 0;
      }
      let any = false;
      for (let i = 0; i < NP; i++) {
        const p = parts[i];
        if (!p.on) continue;
        any = true;
        p.age += dt;
        p.v.y -= 3.5 * dt;
        p.p.addScaledVector(p.v, dt);
        if (p.age >= p.life || p.p.y < -0.004) {
          p.on = false;
          dummy.scale.setScalar(0);
        } else {
          dummy.scale.setScalar(p.r);
        }
        dummy.position.copy(p.p);
        dummy.updateMatrix();
        spurt.setMatrixAt(i, dummy.matrix);
      }
      if (any) spurt.instanceMatrix.needsUpdate = true;
    },
  };
  api.reset();
  return api;
}
