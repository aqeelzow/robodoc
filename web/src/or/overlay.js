import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { PATIENT, COLORS } from "./constants.js";

// AR scan overlay: the current CT slice floats over the patient as an upright
// axial cross-section that slides head-to-feet as the slice index changes.

const SIZE = 0.46; // meters, square slice
const LIFT = 0.04; // gap between the drape and the bottom edge of the slice
const SPAN = 0.36; // half-range along x around the abdomen that the stack maps onto
const X_MIN = Math.max(PATIENT.headX + 0.2, PATIENT.abdomenX - SPAN);
const X_MAX = Math.min(PATIENT.feetX - 0.2, PATIENT.abdomenX + SPAN);
const YAW_TOWARD_CAMERA = THREE.MathUtils.degToRad(20); // tilt the slice face a little toward the default camera
const PEAK_OPACITY = 0.6;
const FADE_S = 0.3;
const GLIDE_RATE = 12; // 1/s, exponential approach to the target x

function makeLabel() {
  const el = document.createElement("div");
  el.style.cssText =
    "background:rgba(20,30,36,0.82);color:#38e1ff;font:600 10px/1 system-ui,sans-serif;" +
    "padding:3px 7px;border-radius:999px;white-space:nowrap;pointer-events:none;" +
    "border:1px solid rgba(56,225,255,0.45);";
  return { el, obj: new CSS2DObject(el) };
}

export function createOverlay(scene, manifest) {
  const studies = new Map();
  for (const s of Array.isArray(manifest?.studies) ? manifest.studies : []) {
    if (s && s.id != null) studies.set(String(s.id), s);
  }

  const loader = new THREE.TextureLoader();
  const cache = new Map(); // studyId -> Texture[]

  function texturesFor(study) {
    const key = String(study.id);
    let list = cache.get(key);
    if (!list) {
      const slices = Array.isArray(study.slices) ? study.slices : [];
      list = slices.map((path) => {
        const tex = loader.load(
          "/studies/" + String(path).replace(/^\/+/, ""),
          undefined,
          undefined,
          () => console.warn(`[or] overlay slice failed to load: ${path}`)
        );
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      });
      cache.set(key, list);
    }
    return list;
  }

  const root = new THREE.Group();
  root.name = "arOverlay";
  root.rotation.y = Math.PI / 2 - YAW_TOWARD_CAMERA; // plane normal points +x, yawed toward +z (camera side)
  root.visible = false;

  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE), material);
  plane.renderOrder = 10;
  root.add(plane);

  const frameMat = new THREE.LineBasicMaterial({
    color: COLORS.arOverlay,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const h = SIZE / 2;
  const frameGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-h, -h, 0),
    new THREE.Vector3(h, -h, 0),
    new THREE.Vector3(h, h, 0),
    new THREE.Vector3(-h, h, 0),
  ]);
  const frame = new THREE.LineLoop(frameGeo, frameMat);
  frame.renderOrder = 11;
  root.add(frame);

  const label = makeLabel();
  label.obj.position.set(0, h + 0.035, 0);
  root.add(label.obj);

  root.position.set(PATIENT.abdomenX, PATIENT.topY + LIFT + h, 0);
  scene.add(root);

  let want = false; // target visibility
  let fade = 0; // 0..1
  let targetX = PATIENT.abdomenX;
  let snapNext = true; // first show jumps straight to the slice position
  let lastText = "";

  function applyFade() {
    material.opacity = PEAK_OPACITY * fade;
    frameMat.opacity = 0.9 * fade;
    label.el.style.opacity = String(fade);
  }

  function update(state) {
    const studyId = state?.viewer?.studyId;
    const study = studyId != null ? studies.get(String(studyId)) : null;
    const slices = study && Array.isArray(study.slices) ? study.slices : [];
    const isCT = !!study && String(study.modality).toUpperCase() === "CT" && slices.length > 0;
    const on = !!state?.ar?.overlayVisible && isCT;

    if (isCT) {
      const textures = texturesFor(study); // preloads the whole stack the first time this study shows up
      const n = slices.length;
      let idx = Math.round(Number(state?.viewer?.sliceIndex));
      if (!Number.isFinite(idx)) idx = 0;
      idx = Math.min(n - 1, Math.max(0, idx));

      const tex = textures[idx];
      if (material.map !== tex) {
        material.map = tex;
        material.needsUpdate = true;
      }
      const t = n > 1 ? idx / (n - 1) : 0.5;
      targetX = X_MIN + (X_MAX - X_MIN) * t; // slice 0 toward the head (-x)
      const text = `${study.modality} · slice ${idx + 1}/${n}`;
      if (text !== lastText) {
        label.el.textContent = text;
        lastText = text;
      }
    }

    if (on && !want && fade === 0) snapNext = true;
    want = on;
    if (want) root.visible = true;
  }

  function tick(dt) {
    if (!root.visible) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;

    if (snapNext) {
      root.position.x = targetX;
      snapNext = false;
    } else {
      root.position.x += (targetX - root.position.x) * (1 - Math.exp(-GLIDE_RATE * step));
    }

    fade = want ? Math.min(1, fade + step / FADE_S) : Math.max(0, fade - step / FADE_S);
    applyFade();
    if (!want && fade === 0) root.visible = false;
  }

  return { update, tick };
}
