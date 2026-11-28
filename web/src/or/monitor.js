import * as THREE from "three";

// Wall-mounted surgical monitor that mirrors the imaging viewer state.
// Placement (meters): screen center (-0.5, 1.75, -2.0), 0.9 x 0.506, yawed
// ~16 deg toward the surgeon. Far side of the table, left of the tray/robot
// (x >= 0.3 for the arm path), so it never crosses tray -> handoff and sits
// inside the default camera frame (NDC ~ -0.1..0.2 x, 0.55..0.8 y).
const CENTER = new THREE.Vector3(-0.5, 1.75, -2.0);
const SURGEON_EYE = new THREE.Vector3(0.3, 1.6, 0.75);
const W = 0.9;
const H = W * 9 / 16;
const CW = 1024;
const CH = 576;
const MONO = "ui-monospace, Menlo, Consolas, monospace";
const CYAN = "#5ee6ff";
const WHITE = "#e6eef2";

function link(parent, a, b, radius, material) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 12), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = true;
  parent.add(m);
  return m;
}

function joint(parent, p, r, material) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), material);
  m.position.copy(p);
  m.castShadow = true;
  parent.add(m);
}

export function createMonitor(scene, manifest) {
  const studies = new Map();
  for (const s of Array.isArray(manifest?.studies) ? manifest.studies : []) {
    if (s && s.id != null) studies.set(String(s.id), s);
  }
  const patients = new Map();
  for (const p of Array.isArray(manifest?.patients) ? manifest.patients : []) {
    if (p && p.id != null) patients.set(String(p.id), p);
  }

  // ---- geometry
  const root = new THREE.Group();
  root.position.copy(CENTER);
  root.rotation.y = Math.atan2(SURGEON_EYE.x - CENTER.x, SURGEON_EYE.z - CENTER.z);
  scene.add(root);

  const dark = new THREE.MeshStandardMaterial({ color: 0x15191c, roughness: 0.5, metalness: 0.3, emissive: 0x0a2a33, emissiveIntensity: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xb8c0c6, roughness: 0.4, metalness: 0.6 });

  const bezel = new THREE.Mesh(new THREE.BoxGeometry(W + 0.06, H + 0.06, 0.05), dark);
  bezel.castShadow = true;
  root.add(bezel);

  const canvas = document.createElement("canvas");
  canvas.width = CW;
  canvas.height = CH;
  const ctx = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(W, H),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
  );
  screen.position.z = 0.026;
  root.add(screen);

  // boom: wall plate -> horizontal arm -> elbow -> short arm to the monitor back
  const arm = new THREE.Group();
  scene.add(arm);
  const wall = new THREE.Vector3(CENTER.x, 2.2, -2.78);
  const elbow = new THREE.Vector3(CENTER.x, 2.2, -2.3);
  const back = new THREE.Vector3(0, 0.15, -0.03).applyMatrix4(root.matrixWorld.compose(root.position, root.quaternion, root.scale));
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.03), metal);
  plate.position.set(wall.x, wall.y, -2.785);
  arm.add(plate);
  link(arm, wall, elbow, 0.03, metal);
  joint(arm, elbow, 0.045, metal);
  link(arm, elbow, back, 0.025, metal);
  joint(arm, back, 0.04, metal);

  // ---- image cache
  const cache = new Map(); // studyId -> HTMLImageElement[]
  let dirty = true;
  function imagesFor(study) {
    const key = String(study.id);
    let list = cache.get(key);
    if (!list) {
      const slices = Array.isArray(study.slices) ? study.slices : [];
      list = slices.map((path) => {
        const img = new Image();
        img.onload = () => {
          img._ready = true;
          dirty = true;
        };
        img.onerror = () => console.warn("[or] monitor: failed to load " + path);
        img.src = "/studies/" + String(path).replace(/^\/+/, "");
        return img;
      });
      cache.set(key, list);
    }
    return list;
  }

  // ---- state + drawing
  let view = { studyId: null, slice: 0, zoom: 1, panX: 0, panY: 0, window: "default" };
  let patientHint = null;
  let lastKey = "";

  function text(str, x, y, color, size, align, base) {
    ctx.font = `${size}px ${MONO}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = base;
    ctx.fillText(str, x, y);
  }

  function drawIdle() {
    ctx.fillStyle = "#05080a";
    ctx.fillRect(0, 0, CW, CH);
    text("RoboDoc", CW / 2, CH / 2 - 30, "rgba(94,230,255,0.45)", 56, "center", "middle");
    text("No study open", CW / 2, CH / 2 + 25, "rgba(230,238,242,0.35)", 28, "center", "middle");
    const name = patientHint?.name;
    if (name) text(name, CW / 2, CH / 2 + 70, "rgba(230,238,242,0.3)", 22, "center", "middle");
  }

  function draw() {
    const study = view.studyId != null ? studies.get(String(view.studyId)) : null;
    if (!study) return drawIdle();
    const slices = Array.isArray(study.slices) ? study.slices : [];
    const n = slices.length;
    const idx = Math.min(Math.max(0, n - 1), Math.max(0, view.slice));
    const img = n ? imagesFor(study)[idx] : null;
    const patient = patients.get(String(study.patientId)) || patientHint;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, CW, CH);

    const wins = study.windows || {};
    const preset = wins[view.window] || wins.default || [0, 255];
    const low = Number(preset[0]);
    const high = Number(preset[1]);

    if (img && img._ready) {
      const iw = img.naturalWidth || 512;
      const ih = img.naturalHeight || 512;
      const fit = Math.min(CW / iw, CH / ih);
      const dw = iw * fit * view.zoom;
      const dh = ih * fit * view.zoom;
      const dx = CW / 2 - dw / 2 - view.panX * dw / 2;
      const dy = CH / 2 - dh / 2 - view.panY * dh / 2;
      const w = Math.max(1, (high - low) / 255);
      const c = Math.min(0.98, Math.max(0.02, (low + high) / 510));
      const b = 0.5 / c;
      const k = Math.min(20, 1 / (w * b));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, CW, CH);
      ctx.clip();
      ctx.filter = `brightness(${b.toFixed(3)}) contrast(${k.toFixed(3)})`;
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
      ctx.filter = "none";
    } else {
      text("Loading...", CW / 2, CH / 2, "rgba(230,238,242,0.4)", 24, "center", "middle");
    }

    const pad = 18;
    const line = 24;
    const sz = 18;
    const who = patient ? `${patient.name || ""}${patient.age != null ? ", " + patient.age + "y" : ""}` : "";
    text(who, pad, pad, CYAN, sz, "left", "top");
    text(study.description || study.bodyPart || "", pad, pad + line, WHITE, sz, "left", "top");
    text(study.date || "", pad, pad + line * 2, WHITE, sz, "left", "top");

    text(String(study.modality || ""), CW - pad, pad, CYAN, sz, "right", "top");
    text(`Slice ${n ? idx + 1 : 0} / ${n}`, CW - pad, pad + line, WHITE, sz, "right", "top");

    text(`Zoom ${Number(view.zoom).toFixed(1)}×`, pad, CH - pad - line, WHITE, sz, "left", "bottom");
    text(String(view.window).replace(/_/g, " "), pad, CH - pad, CYAN, sz, "left", "bottom");

    const ww = Math.round(high - low);
    const wl = Math.round((high + low) / 2);
    text(`W:${ww} L:${wl}`, CW - pad, CH - pad, WHITE, sz, "right", "bottom");
  }

  function update(state) {
    const v = state?.viewer || {};
    const study = v.studyId != null ? studies.get(String(v.studyId)) : null;
    const slice = Math.round(Number(v.sliceIndex));
    const zoom = Number(v.zoom);
    const next = {
      studyId: study ? String(study.id) : null,
      slice: Number.isFinite(slice) ? slice : 0,
      zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1,
      panX: Number.isFinite(Number(v.pan?.x)) ? Number(v.pan.x) : 0,
      panY: Number.isFinite(Number(v.pan?.y)) ? Number(v.pan.y) : 0,
      window: v.window || "default",
    };
    const ph = state?.patient || (study ? null : [...patients.values()][0]) || null;
    if (ph !== patientHint && JSON.stringify(ph) !== JSON.stringify(patientHint)) {
      patientHint = ph;
      dirty = true;
    }
    const key = JSON.stringify(next);
    if (key !== lastKey) {
      lastKey = key;
      view = next;
      dirty = true;
      if (study) imagesFor(study); // start preloading the stack
    }
  }

  function tick() {
    if (!dirty) return;
    dirty = false;
    draw();
    texture.needsUpdate = true;
  }

  return { update, tick };
}
