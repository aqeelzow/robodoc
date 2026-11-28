import * as THREE from "three";
import { drawAnatomy } from "./anatomy.js";
import { LABELS, SURGEON } from "./constants.js";

// AR glasses: the surgeon's-eye view. Takes the camera from OrbitControls, flies
// it into the surgeon's eyes and shows a camera-parented HUD (steps, CT, anatomy)
// plus world-space markers on the instruments.
//
// Camera numbers (projected at 1056x800, fov 66, eye = stage.surgeonHead ~(0.3, 1.70, 0.67)):
// abdomen ~(-0.35, -0.04) NDC, handoff point ~(0, -0.78), tray slots 0..6 ~(0.18..0.51, 0.48),
// robot ~(0.58, 0.59).
// The HUD keeps the left 25% (steps) and the lower-right column (scan + diagram)
// and leaves the center column free for the patient, tray and handoff.

const EYE_FALLBACK = { x: SURGEON.position.x, y: SURGEON.position.y + 1.62, z: SURGEON.position.z };
const LOOK = new THREE.Vector3(0.22, 0.9, -0.25); // across the abdomen toward the tray; keeps the field (NDC ~-0.22,-0.14) clear of the left HUD column
const SURGEON_FOV = 66;
const SURGEON_NEAR = 0.02;
const FLY_S = 1.2;
const HOLD_S = 1.3; // keep writing the room pose after landing so a late focus drift can't yank it
const HUD_FADE_S = 0.3;
const PANEL_FADE_S = 0.3;
const HUD_D = 1; // HUD plane distance in front of the camera
const HIDE_HEAD_DIST = 0.45;
// look-around (surgeon view): yaw relative to the default view, pitch absolute (natural head range)
const YAW_MAX = THREE.MathUtils.degToRad(75);
const PITCH_MIN = THREE.MathUtils.degToRad(-68); // a bit past -60 so the hands/handoff point are reachable
const PITCH_MAX = THREE.MathUtils.degToRad(25);
const FOV_MIN = 50;
const FOV_MAX = 75;
const LOOK_SMOOTH = 14; // 1/s
const CLICK_PX = 5;

export const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
export const CYAN = "#5ee6ff";
export const CYAN_DIM = "rgba(94,230,255,0.55)";
export const WHITE = "#eefaff";
export const AMBER = "#ffbf47";
export const BG = "rgba(4,30,40,0.74)";

function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function approach(cur, target, dt, s) {
  const step = dt / s;
  return cur < target ? Math.min(target, cur + step) : Math.max(target, cur - step);
}

export function makeCanvasPlane(cw, ch, renderOrder) {
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { canvas, ctx, texture, material, mesh, aspect: cw / ch };
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Holographic panel frame: translucent fill, thin cyan edge, brighter corner brackets.
// `style` ({ bg, edge, accent }) recolors it, e.g. for the scenario win/fail cards.
export function drawFrame(ctx, w, h, style) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  roundRect(ctx, 3, 3, w - 6, h - 6, 14);
  ctx.fillStyle = style?.bg || BG;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = style?.edge || "rgba(94,230,255,0.55)";
  ctx.stroke();
  ctx.strokeStyle = style?.accent || CYAN;
  ctx.lineWidth = 4;
  const L = 26;
  for (const [x, y, dx, dy] of [[4, 4, 1, 1], [w - 4, 4, -1, 1], [4, h - 4, 1, -1], [w - 4, h - 4, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(x, y + dy * L);
    ctx.lineTo(x, y);
    ctx.lineTo(x + dx * L, y);
    ctx.stroke();
  }
}

export function setFont(ctx, weight, size) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

export function wrap(ctx, text, maxW) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const w of words) {
    const test = line ? line + " " + w : w;
    if (line && ctx.measureText(test).width > maxW) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

export function ellipsize(ctx, text, maxW) {
  let s = String(text || "");
  if (ctx.measureText(s).width <= maxW) return s;
  while (s.length > 1 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
  return s + "…";
}

function label(name) {
  return LABELS[name] || String(name || "").replace(/_/g, " ");
}

export function createARView(stage, instruments, manifest, procedure) {
  const { scene, camera, controls } = stage;
  const steps = Array.isArray(procedure?.steps) ? procedure.steps : [];
  const studies = new Map();
  for (const s of Array.isArray(manifest?.studies) ? manifest.studies : []) {
    if (s && s.id != null) studies.set(String(s.id), s);
  }
  if (!camera.parent) scene.add(camera); // camera children (the HUD) only render if the camera is in the graph

  // ---------------------------------------------------------------- state
  let wantSurgeon = false;
  let panelsWanted = { steps: true, scan: true, diagram: true };
  let stepIndex = 0;
  let task = null; // { action, instrument }
  let viewerKey = "";
  let study = null;
  let sliceIdx = 0;
  let instLoc = {}; // name -> location
  let lastState = null;
  // Local override (scenario mode): { view?, stepIndex?, panels?: {steps,scan,diagram}, suggested?: name|null }.
  // Any key present wins over server state; setOverride(null) hands control back to state.
  let override = null;
  let suggestedOverride; // undefined = the step's instrument, null = none

  // ---------------------------------------------------------------- camera
  // phase: room | in | surgeon | hudOut | out | hold
  let phase = "room";
  let phaseT = 0;
  let elapsed = 0;
  let swayAmp = 0;
  const saved = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: camera.fov, near: camera.near };
  const from = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: camera.fov };
  const eye = new THREE.Vector3();
  const tmpP = new THREE.Vector3();
  const tmpT = new THREE.Vector3();

  function eyePos(out) {
    const h = stage.surgeonHead;
    if (h && typeof h.getWorldPosition === "function") {
      h.updateWorldMatrix?.(true, false);
      return h.getWorldPosition(out);
    }
    return out.set(EYE_FALLBACK.x, EYE_FALLBACK.y, EYE_FALLBACK.z);
  }

  // Head and glasses meshes of the surgeon figure, hidden while we're inside them.
  let headMeshes = null;
  function findHeadMeshes() {
    headMeshes = [];
    const root = stage.surgeonHead?.parent;
    if (!root) return;
    const box = new THREE.Box3();
    root.updateWorldMatrix(true, true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      // Anything whose top reaches up near eye level (head, cap, glasses, and the torso capsule,
      // whose center is low but whose top sits right under the camera) would fill the view.
      box.setFromObject(o);
      if (box.max.y > 1.42) headMeshes.push(o);
    });
  }
  let headHidden = false;
  function setHeadHidden(on) {
    if (on === headHidden) return;
    if (!headMeshes) findHeadMeshes();
    headHidden = on;
    for (const m of headMeshes) m.visible = !on;
  }

  function quietControls() {
    // OrbitControls.update() still runs every frame while disabled; drop any leftover damping.
    try {
      controls._sphericalDelta?.set(0, 0, 0);
      controls._panOffset?.set(0, 0, 0);
      if (typeof controls._scale === "number") controls._scale = 1;
    } catch {
      /* private fields moved: harmless */
    }
  }

  // ---------------------------------------------------------------- look-around
  const look = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0, fov: SURGEON_FOV, tFov: SURGEON_FOV, baseYaw: 0, basePitch: 0, dist: 1 };
  function resetLook() {
    eyePos(eye);
    const d = tmpT.copy(LOOK).sub(eye);
    look.dist = Math.max(0.3, d.length());
    look.baseYaw = Math.atan2(-d.x, -d.z);
    look.basePitch = Math.asin(THREE.MathUtils.clamp(d.y / look.dist, -1, 1));
    look.yaw = look.tYaw = 0;
    look.pitch = look.tPitch = 0;
    look.fov = look.tFov = SURGEON_FOV;
  }
  function clampLook() {
    look.tYaw = THREE.MathUtils.clamp(look.tYaw, -YAW_MAX, YAW_MAX);
    look.tPitch = THREE.MathUtils.clamp(look.tPitch, PITCH_MIN - look.basePitch, PITCH_MAX - look.basePitch);
    look.tFov = THREE.MathUtils.clamp(look.tFov, FOV_MIN, FOV_MAX);
  }
  function smoothLook(dt) {
    const a = 1 - Math.exp(-dt * LOOK_SMOOTH);
    look.yaw += (look.tYaw - look.yaw) * a;
    look.pitch += (look.tPitch - look.pitch) * a;
    look.fov += (look.tFov - look.fov) * a;
  }
  const lookActive = () => phase === "surgeon";

  let interaction = null; // interact.js instance (hover/click/gaze), set by index.js
  const dom = stage.renderer?.domElement || null;
  let drag = null; // { id, x, y, sx, sy, moved, dragging }
  let hintShown = false;
  const hintEl = document.createElement("div");
  Object.assign(hintEl.style, {
    position: "absolute",
    left: "50%",
    top: "64px",
    transform: "translateX(-50%)",
    zIndex: "15",
    pointerEvents: "none",
    padding: "6px 14px",
    borderRadius: "999px",
    background: "rgba(4,30,40,0.82)",
    border: "1px solid rgba(94,230,255,0.5)",
    color: WHITE,
    font: `600 12.5px ${FONT}`,
    letterSpacing: "0.3px",
    opacity: "0",
    transition: "opacity 0.4s",
    whiteSpace: "nowrap",
  });
  hintEl.textContent = "Move the mouse to look around · scroll to zoom · click things to act";
  let hintT = 0;
  try {
    dom?.parentElement?.appendChild(hintEl);
  } catch {
    /* ignore */
  }
  function hideHint() {
    if (hintT > 0) hintT = Math.min(hintT, 0.01);
  }
  function tickHint(dt) {
    if (!hintShown && phase === "surgeon" && phaseT > 0.3) {
      hintShown = true;
      hintT = 7;
    }
    if (hintT > 0) hintT -= dt;
    const on = hintT > 0 && phase === "surgeon";
    const want = on ? "1" : "0";
    if (hintEl.style.opacity !== want) hintEl.style.opacity = want;
  }

  // Mouse: where the cursor is on screen sets where you look (center = straight ahead).
  function lookFromCursor(x, y) {
    const r = dom.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const shape = (v) => {
      const a = Math.max(0, Math.abs(v) - 0.06) / 0.94; // small dead zone at the center
      return Math.sign(v) * Math.pow(Math.min(1, a), 1.25);
    };
    const nx = shape(((x - r.left) / r.width) * 2 - 1);
    const ny = shape(((y - r.top) / r.height) * 2 - 1);
    look.tYaw = -nx * YAW_MAX * 0.85;
    const up = PITCH_MAX - look.basePitch;
    const down = PITCH_MIN - look.basePitch;
    look.tPitch = ny < 0 ? -ny * up * 0.9 : ny * down * 0.9;
    clampLook();
  }

  function onPointerDown(e) {
    if (!lookActive()) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (e.pointerType === "mouse") {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, dragging: false, mouse: true };
      return;
    }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: 0, dragging: false };
    try {
      dom.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }
  function onPointerMove(e) {
    if (!lookActive()) return;
    if (e.pointerType === "mouse") {
      if (drag?.mouse) drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
      lookFromCursor(e.clientX, e.clientY);
      interaction?.setPointer(e.clientX, e.clientY);
      if (Math.abs(look.tYaw) > 0.05 || Math.abs(look.tPitch) > 0.05) hideHint();
      return;
    }
    if (drag && e.pointerId === drag.id) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
      if (!drag.dragging && drag.moved >= CLICK_PX) {
        drag.dragging = true;
        interaction?.setPointer(null);
        hideHint();
      }
      if (drag.dragging) {
        // grab-the-world: the scene follows the cursor (~1:1 at the current fov)
        const k = THREE.MathUtils.degToRad(look.fov) / Math.max(200, dom.clientHeight || 800);
        look.tYaw += dx * k;
        look.tPitch += dy * k;
        clampLook();
      }
      return;
    }
    if (e.pointerType === "mouse") interaction?.setPointer(e.clientX, e.clientY);
  }
  function endDrag(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const wasClick = !drag.dragging && drag.moved < CLICK_PX * 3;
    const wasMouse = drag.mouse;
    drag = null;
    if (wasMouse) {
      if (lookActive() && wasClick && !cancelled) interaction?.click(e.clientX, e.clientY);
      return;
    }
    try {
      dom.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (!lookActive()) return;
    if (wasClick && !cancelled) interaction?.click(e.clientX, e.clientY);
    if (e.pointerType === "mouse") interaction?.setPointer(e.clientX, e.clientY);
  }
  function onWheel(e) {
    if (!lookActive()) return;
    e.preventDefault();
    look.tFov += Math.sign(e.deltaY) * Math.min(4, Math.abs(e.deltaY) * 0.02);
    clampLook();
  }
  if (dom) {
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", (e) => endDrag(e, false));
    dom.addEventListener("pointercancel", (e) => endDrag(e, true));
    dom.addEventListener("pointerleave", () => {
      if (!drag) interaction?.setPointer(null);
    });
    dom.addEventListener("wheel", onWheel, { passive: false });
  }
  function tickPointer() {
    if (!dom) return;
    const active = lookActive();
    interaction?.setEnabled(active);
    if (!active && drag) drag = null;
    const cur = !active ? "" : drag?.dragging ? "grabbing" : interaction?.hoverKey?.() ? "pointer" : "crosshair";
    if (dom.style.cursor !== cur) dom.style.cursor = cur;
  }

  function startPhase(p) {
    phase = p;
    phaseT = 0;
    from.pos.copy(camera.position);
    from.target.copy(controls.target);
    from.fov = camera.fov;
  }

  function enterSurgeon() {
    if (phase === "room") {
      saved.pos.copy(camera.position);
      saved.target.copy(controls.target);
      saved.fov = camera.fov;
      saved.near = camera.near;
      try {
        stage.setCameraFocus?.("default");
      } catch {
        /* ignore */
      }
    }
    controls.enabled = false;
    quietControls();
    if (phase !== "surgeon" && phase !== "hudOut" && phase !== "in") resetLook();
    if (phase === "hudOut") phase = "surgeon";
    else if (phase !== "in" && phase !== "surgeon") startPhase("in");
  }

  function leaveSurgeon() {
    if (phase === "surgeon") phase = "hudOut";
    else if (phase === "in") startPhase("out");
  }

  function applyCamera(pos, target, fov, near) {
    camera.position.copy(pos);
    controls.target.copy(target);
    camera.lookAt(target);
    let changed = false;
    if (Math.abs(camera.fov - fov) > 1e-4) {
      camera.fov = fov;
      changed = true;
    }
    if (Math.abs(camera.near - near) > 1e-6) {
      camera.near = near;
      changed = true;
    }
    if (changed) camera.updateProjectionMatrix();
  }

  function surgeonPose(outP, outT) {
    eyePos(outP);
    const yaw = look.baseYaw + look.yaw;
    const pitch = look.basePitch + look.pitch;
    const cp = Math.cos(pitch);
    outT.set(outP.x - Math.sin(yaw) * cp * look.dist, outP.y + Math.sin(pitch) * look.dist, outP.z - Math.cos(yaw) * cp * look.dist);
    if (swayAmp > 0) {
      const t = elapsed;
      outP.x += swayAmp * 0.006 * Math.sin(t * 0.71);
      outP.y += swayAmp * 0.004 * Math.sin(t * 1.13 + 1);
      outT.x += swayAmp * 0.012 * Math.sin(t * 0.43 + 2);
      outT.y += swayAmp * 0.007 * Math.sin(t * 0.67);
    }
  }

  function tickCamera(dt) {
    if (phase === "room") return;
    phaseT += dt;
    quietControls();
    if (phase === "in") {
      swayAmp = 0;
      const k = ease(Math.min(1, phaseT / FLY_S));
      surgeonPose(tmpP, tmpT);
      tmpP.lerpVectors(from.pos, tmpP, k);
      tmpT.lerpVectors(from.target, tmpT, k);
      applyCamera(tmpP, tmpT, from.fov + (look.fov - from.fov) * k, SURGEON_NEAR);
      if (phaseT >= FLY_S) {
        phase = "surgeon";
        phaseT = 0;
      }
    } else if (phase === "surgeon" || phase === "hudOut") {
      swayAmp = Math.min(1, swayAmp + dt);
      smoothLook(dt);
      surgeonPose(tmpP, tmpT);
      applyCamera(tmpP, tmpT, look.fov, SURGEON_NEAR);
      if (phase === "hudOut" && hudAlpha <= 0) startPhase("out");
    } else if (phase === "out") {
      const k = ease(Math.min(1, phaseT / FLY_S));
      tmpP.lerpVectors(from.pos, saved.pos, k);
      tmpT.lerpVectors(from.target, saved.target, k);
      applyCamera(tmpP, tmpT, from.fov + (saved.fov - from.fov) * k, k < 0.5 ? SURGEON_NEAR : saved.near);
      if (phaseT >= FLY_S) startPhase("hold");
    } else if (phase === "hold") {
      applyCamera(saved.pos, saved.target, saved.fov, saved.near);
      if (phaseT >= HOLD_S) {
        phase = "room";
        controls.enabled = true;
      }
    }
    setHeadHidden(phase !== "room" && phase !== "hold" && camera.position.distanceTo(eyePos(eye)) < HIDE_HEAD_DIST);
  }

  // ---------------------------------------------------------------- HUD
  const hud = new THREE.Group();
  hud.name = "arHud";
  hud.visible = false;
  camera.add(hud);
  let hudAlpha = 0;

  const stepsP = makeCanvasPlane(512, 1000, 1010);
  const scanP = makeCanvasPlane(512, 500, 1010);
  const diagP = makeCanvasPlane(512, 460, 1010);
  const chipP = makeCanvasPlane(512, 72, 1012);
  const panels = { steps: stepsP, scan: scanP, diagram: diagP };
  const panelAlpha = { steps: 0, scan: 0, diagram: 0 };
  hud.add(stepsP.mesh, scanP.mesh, diagP.mesh, chipP.mesh);
  let stepsContentH = 1000;

  // glasses vignette: transparent center, darkened elliptical edge, faint cyan rim
  const vig = makeCanvasPlane(256, 256, 1005);
  {
    const c = vig.ctx;
    const g = c.createRadialGradient(128, 128, 70, 128, 128, 182);
    g.addColorStop(0, "rgba(0,12,18,0)");
    g.addColorStop(0.7, "rgba(0,14,20,0.28)");
    g.addColorStop(0.9, "rgba(10,60,75,0.42)");
    g.addColorStop(1, "rgba(0,8,12,0.7)");
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
    vig.texture.needsUpdate = true;
  }
  hud.add(vig.mesh);

  let layoutKey = "";
  let layoutInfo = null; // last computed HUD rects (HUD-plane units, camera space), for add-on panels
  function layout() {
    const key = `${camera.aspect.toFixed(4)}|${camera.fov.toFixed(2)}`;
    if (key === layoutKey) return;
    layoutKey = key;
    const halfH = HUD_D * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const halfW = halfH * camera.aspect;
    const m = 0.04 * halfH; // edge margin
    const place = (p, w, h, cx, cy) => {
      p.mesh.scale.set(w, h, 1);
      p.mesh.position.set(cx, cy, -HUD_D);
    };

    vig.mesh.scale.set(halfW * 2.02, halfH * 2.02, 1);
    vig.mesh.position.set(0, 0, -HUD_D * 1.001);

    // left column: steps, full height if needed, width ~23% of the view
    let wL = Math.min(0.46 * halfW, 0.62 * halfH);
    let hL = wL / stepsP.aspect;
    const maxH = 2 * halfH - 2 * m;
    if (hL > maxH) {
      hL = maxH;
      wL = hL * stepsP.aspect;
    }
    place(stepsP, wL, hL, -halfW + m + wL / 2, halfH - m - hL / 2);

    // right column: scan over diagram, starting below the tray/robot (v < +0.40)
    let wR = Math.min(0.38 * halfW, 0.52 * halfH);
    const gap = 0.025 * halfH;
    const top = 0.4 * halfH;
    const avail = top - (-halfH + m);
    let need = wR / scanP.aspect + gap + wR / diagP.aspect;
    if (need > avail) wR *= avail / need;
    const hS = wR / scanP.aspect;
    const hD = wR / diagP.aspect;
    const xR = halfW - m - wR / 2;
    place(scanP, wR, hS, xR, top - hS / 2);
    place(diagP, wR, hD, xR, top - hS - gap - hD / 2);

    // chip: top center, above the tray
    const wC = Math.min(0.5 * halfW, 0.7 * halfH);
    place(chipP, wC, wC / chipP.aspect, 0, halfH - m - wC / chipP.aspect / 2);
    layoutInfo = {
      key,
      halfW,
      halfH,
      m,
      gap,
      d: HUD_D,
      steps: { cx: -halfW + m + wL / 2, top: halfH - m, w: wL },
      scan: { cx: xR, cy: top - hS / 2, w: wR, h: hS },
      diagram: { cx: xR, cy: top - hS - gap - hD / 2, w: wR, h: hD },
      chip: { cx: 0, cy: halfH - m - wC / chipP.aspect / 2, w: wC, h: wC / chipP.aspect },
    };
    stepsDirty = true; // re-crop the steps plane to its content after a relayout
  }

  // ---- steps panel
  let stepsDirty = true;
  function drawSteps() {
    const ctx = stepsP.ctx;
    const W = 512;
    const pad = 28;
    const tw = W - pad * 2;
    const n = steps.length;
    const step = steps[stepIndex] || null;
    // measure first so the frame hugs the content
    let y = pad + 6;
    setFont(ctx, 700, 26);
    y += 34; // header
    setFont(ctx, 700, 36);
    const titleLines = wrap(ctx, step?.title || "No procedure loaded", tw);
    y += 8 + titleLines.length * 42;
    setFont(ctx, 400, 26);
    const detailLines = wrap(ctx, step?.detail || "", tw);
    y += 6 + detailLines.length * 33;
    setFont(ctx, 500, 25);
    const cautionLines = step?.caution ? wrap(ctx, step.caution, tw - 28) : [];
    if (cautionLines.length) y += 18 + 36 + cautionLines.length * 32 + 14;
    y += 26 + 30; // divider + "CHECKLIST"
    y += n * 42;
    y += 24 + 40; // suggested
    const H = Math.min(1000, y + pad);
    stepsContentH = H;

    drawFrame(ctx, W, H);
    y = pad + 6;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    setFont(ctx, 700, 26);
    ctx.fillStyle = CYAN;
    ctx.fillText(n ? `STEP ${stepIndex + 1}/${n}` : "STEP –", pad, y);
    setFont(ctx, 600, 18);
    ctx.fillStyle = CYAN_DIM;
    ctx.textAlign = "right";
    ctx.fillText("AR · PROCEDURE", W - pad, y + 6);
    ctx.textAlign = "left";
    y += 34;

    setFont(ctx, 700, 36);
    ctx.fillStyle = WHITE;
    y += 8;
    for (const l of titleLines) {
      ctx.fillText(l, pad, y);
      y += 42;
    }
    setFont(ctx, 400, 26);
    ctx.fillStyle = "rgba(225,245,250,0.85)";
    y += 6;
    for (const l of detailLines) {
      ctx.fillText(l, pad, y);
      y += 33;
    }
    if (cautionLines.length) {
      y += 18;
      const bh = 36 + cautionLines.length * 32 + 8;
      roundRect(ctx, pad - 8, y - 8, tw + 16, bh, 10);
      ctx.fillStyle = "rgba(255,170,40,0.14)";
      ctx.fill();
      ctx.fillStyle = AMBER;
      ctx.fillRect(pad - 8, y - 8, 5, bh);
      setFont(ctx, 700, 22);
      ctx.fillText("⚠ CAUTION", pad + 8, y);
      y += 36;
      setFont(ctx, 500, 25);
      for (const l of cautionLines) {
        ctx.fillText(l, pad + 8, y);
        y += 32;
      }
      y += 14;
    }

    y += 12;
    ctx.fillStyle = "rgba(94,230,255,0.35)";
    ctx.fillRect(pad, y, tw, 2);
    y += 14;
    setFont(ctx, 700, 18);
    ctx.fillStyle = CYAN_DIM;
    ctx.fillText("CHECKLIST", pad, y);
    y += 30;
    steps.forEach((s, i) => {
      const cur = i === stepIndex;
      const done = i < stepIndex;
      if (cur) {
        ctx.fillStyle = "rgba(94,230,255,0.18)";
        ctx.fillRect(pad - 8, y - 6, tw + 16, 38);
        ctx.fillStyle = CYAN;
        ctx.fillRect(pad - 8, y - 6, 5, 38);
      }
      setFont(ctx, cur ? 700 : 500, 23);
      ctx.fillStyle = cur ? WHITE : done ? "rgba(140,210,225,0.45)" : "rgba(200,230,238,0.55)";
      const glyph = done ? "✓" : cur ? "▸" : String(i + 1);
      ctx.fillText(glyph, pad + 4, y);
      ctx.fillText(ellipsize(ctx, s?.title || "", tw - 44), pad + 38, y);
      y += 42;
    });

    y += 24;
    setFont(ctx, 500, 24);
    ctx.fillStyle = "rgba(225,245,250,0.75)";
    const pre = "Suggested: ";
    ctx.fillText(pre, pad, y);
    setFont(ctx, 700, 24);
    ctx.fillStyle = CYAN;
    ctx.fillText(step?.instrument ? label(step.instrument) : "–", pad + ctx.measureText(pre).width + 4, y);
    stepsP.texture.needsUpdate = true;
  }

  // ---- scan panel
  const imgCache = new Map(); // studyId -> HTMLImageElement[]
  let scanDirty = true;
  function imagesFor(s) {
    const key = String(s.id);
    let list = imgCache.get(key);
    if (!list) {
      const slices = Array.isArray(s.slices) ? s.slices : [];
      list = slices.map((path) => {
        const img = new Image();
        img.onload = () => {
          img._ready = true;
          scanDirty = true;
        };
        img.onerror = () => console.warn("[or] ar: failed to load " + path);
        img.src = "/studies/" + String(path).replace(/^\/+/, "");
        return img;
      });
      imgCache.set(key, list);
    }
    return list;
  }

  function drawScan() {
    const ctx = scanP.ctx;
    const W = 512;
    const H = 500;
    drawFrame(ctx, W, H);
    const pad = 24;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const isCT = study && String(study.modality || "").toUpperCase() === "CT";
    const n = isCT && Array.isArray(study.slices) ? study.slices.length : 0;
    setFont(ctx, 700, 26);
    ctx.fillStyle = CYAN;
    ctx.fillText(isCT ? `CT · slice ${n ? sliceIdx + 1 : 0}/${n}` : "SCAN", pad, pad);
    const box = { x: pad, y: pad + 44, w: W - pad * 2, h: H - pad * 2 - 44 };
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    ctx.fillRect(box.x, box.y, box.w, box.h);
    const msg = (m) => {
      setFont(ctx, 500, 26);
      ctx.fillStyle = "rgba(225,245,250,0.6)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(m, box.x + box.w / 2, box.y + box.h / 2);
    };
    if (!isCT || !n) {
      msg(study && !isCT ? "No CT open" : "No study open");
    } else {
      const img = imagesFor(study)[sliceIdx];
      if (img && img._ready) {
        const iw = img.naturalWidth || 512;
        const ih = img.naturalHeight || 512;
        const fit = Math.min(box.w / iw, box.h / ih);
        const dw = iw * fit;
        const dh = ih * fit;
        ctx.globalAlpha = 0.92;
        ctx.drawImage(img, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
        ctx.globalAlpha = 1;
      } else msg("Loading…");
    }
    ctx.strokeStyle = "rgba(94,230,255,0.4)";
    ctx.lineWidth = 2;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    scanP.texture.needsUpdate = true;
  }

  // ---- diagram panel
  let diagDirty = true;
  let diagClock = 0;
  function currentAnatomy() {
    const a = steps[stepIndex]?.anatomy;
    return Array.isArray(a) ? a : [];
  }
  function drawDiagram() {
    const ctx = diagP.ctx;
    const W = 512;
    const H = 460;
    drawFrame(ctx, W, H);
    const pad = 22;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    setFont(ctx, 700, 24);
    ctx.fillStyle = CYAN;
    ctx.fillText("ANATOMY", pad, pad);
    const hl = currentAnatomy();
    setFont(ctx, 500, 18);
    ctx.fillStyle = "rgba(225,245,250,0.6)";
    ctx.textAlign = "right";
    ctx.fillText(hl.length ? `${hl.length} highlighted` : "overview", W - pad, pad + 5);
    ctx.textAlign = "left";
    const bx = 14;
    const by = pad + 38;
    const bw = W - 28;
    const bh = H - by - 14;
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bw, bh);
    ctx.clip();
    ctx.translate(bx, by);
    try {
      drawAnatomy(ctx, bw, bh, { highlight: hl, t: elapsed });
    } catch (e) {
      if (!drawDiagram._warned) {
        drawDiagram._warned = true;
        console.warn("[or] ar: drawAnatomy failed", e);
      }
    }
    ctx.restore();
    diagP.texture.needsUpdate = true;
  }

  // ---- instrument callout chip
  let chipKey = "";
  function drawChip(text) {
    const ctx = chipP.ctx;
    const W = 512;
    const H = 72;
    ctx.clearRect(0, 0, W, H);
    if (!text) {
      chipP.texture.needsUpdate = true;
      return;
    }
    setFont(ctx, 700, 30);
    const tw = Math.min(W - 8, ctx.measureText(text).width + 64);
    const x = (W - tw) / 2;
    roundRect(ctx, x, 6, tw, H - 12, (H - 12) / 2);
    ctx.fillStyle = "rgba(4,30,40,0.8)";
    ctx.fill();
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = WHITE;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, W / 2, H / 2 + 1);
    chipP.texture.needsUpdate = true;
  }

  // ---------------------------------------------------------------- world markers
  const markerMat = new THREE.MeshBasicMaterial({
    color: 0x5ee6ff,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const nextMat = markerMat.clone();
  nextMat.color.set(0x9ff3ff);

  // moving instrument: billboard ring + down arrow
  const mover = new THREE.Group();
  const moverRing = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.068, 40), markerMat);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.05, 16), markerMat);
  arrow.rotation.x = Math.PI; // point down
  mover.add(moverRing);
  mover.visible = arrow.visible = false;
  moverRing.renderOrder = arrow.renderOrder = 1000;
  scene.add(mover, arrow);

  // suggested instrument on the tray: flat ring + floating tag
  const nextRing = new THREE.Mesh(new THREE.RingGeometry(0.04, 0.05, 36), nextMat);
  nextRing.rotation.x = -Math.PI / 2;
  nextRing.renderOrder = 1000;
  nextRing.visible = false;
  scene.add(nextRing);
  const tagCanvas = document.createElement("canvas");
  tagCanvas.width = 320;
  tagCanvas.height = 72;
  const tagCtx = tagCanvas.getContext("2d");
  const tagTex = new THREE.CanvasTexture(tagCanvas);
  tagTex.colorSpace = THREE.SRGBColorSpace;
  const tagMat = new THREE.SpriteMaterial({ map: tagTex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false });
  const tag = new THREE.Sprite(tagMat);
  tag.scale.set(0.2, 0.045, 1);
  tag.renderOrder = 1001;
  tag.visible = false;
  scene.add(tag);
  let tagKey = "";
  function drawTag(text) {
    const c = tagCtx;
    c.clearRect(0, 0, 320, 72);
    setFont(c, 700, 30);
    const tw = Math.min(316, c.measureText(text).width + 40);
    roundRect(c, (320 - tw) / 2, 6, tw, 60, 30);
    c.fillStyle = "rgba(4,30,40,0.82)";
    c.fill();
    c.strokeStyle = CYAN;
    c.lineWidth = 3;
    c.stroke();
    c.fillStyle = WHITE;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, 160, 37);
    tagTex.needsUpdate = true;
  }

  const wp = new THREE.Vector3();
  function tickMarkers() {
    const a = hudAlpha;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 6);
    const movingName = task?.instrument;
    const moving = movingName ? instruments?.meshes?.[movingName] : null;
    if (moving && a > 0) {
      moving.getWorldPosition(wp);
      mover.position.copy(wp);
      mover.quaternion.copy(camera.quaternion);
      moverRing.scale.setScalar(1 + 0.25 * pulse);
      arrow.position.set(wp.x, wp.y + 0.11 + 0.015 * Math.sin(elapsed * 5), wp.z);
      markerMat.opacity = a * (0.6 + 0.4 * pulse);
      mover.visible = arrow.visible = true;
    } else mover.visible = arrow.visible = false;

    const sName = suggestedOverride === undefined ? steps[stepIndex]?.instrument : suggestedOverride;
    const sMesh = !moving && sName ? instruments?.meshes?.[sName] : null;
    const onTray = sMesh && (instLoc[sName] || "tray") === "tray";
    if (onTray && a > 0) {
      sMesh.getWorldPosition(wp);
      nextRing.position.set(wp.x, wp.y + 0.004, wp.z);
      const s = 1 + 0.12 * Math.sin(elapsed * 2.2);
      nextRing.scale.set(s, s, s);
      nextMat.opacity = a * (0.45 + 0.2 * Math.sin(elapsed * 2.2));
      const key = "Next: " + label(sName);
      if (key !== tagKey) {
        tagKey = key;
        drawTag(key);
      }
      tag.position.set(wp.x, wp.y + 0.11 + 0.006 * Math.sin(elapsed * 1.7), wp.z);
      tagMat.opacity = a;
      nextRing.visible = tag.visible = true;
    } else nextRing.visible = tag.visible = false;
  }

  // ---------------------------------------------------------------- tick
  function tickHud(dt) {
    const hudTarget = phase === "surgeon" && phaseT > 0 ? 1 : 0;
    hudAlpha = approach(hudAlpha, hudTarget, dt, hudTarget ? HUD_FADE_S : HUD_FADE_S * 0.8);
    hud.visible = hudAlpha > 0;
    if (!hud.visible) {
      for (const k of Object.keys(panels)) panels[k].mesh.visible = false;
      return;
    }
    layout();
    for (const k of Object.keys(panels)) {
      panelAlpha[k] = approach(panelAlpha[k], panelsWanted[k] ? 1 : 0, dt, PANEL_FADE_S);
      const p = panels[k];
      const op = hudAlpha * panelAlpha[k];
      p.material.opacity = op;
      p.mesh.visible = op > 0.001;
    }
    vig.material.opacity = hudAlpha;
    vig.mesh.visible = true;

    if (stepsDirty && stepsP.mesh.visible) {
      stepsDirty = false;
      drawSteps();
      // crop the plane to the drawn content so empty canvas doesn't eat layout space
      const frac = stepsContentH / 1000;
      stepsP.texture.repeat.set(1, frac);
      stepsP.texture.offset.set(0, 1 - frac);
      stepsLayoutFix(frac);
    }
    if (scanDirty && scanP.mesh.visible) {
      scanDirty = false;
      drawScan();
    }
    if (diagP.mesh.visible) {
      diagClock += dt;
      const animate = currentAnatomy().length > 0;
      if (diagDirty || (animate && diagClock >= 0.1)) {
        diagDirty = false;
        diagClock = 0;
        drawDiagram();
      }
    }
    const chip = task
      ? task.action === "return"
        ? `← Returning ${label(task.instrument).toLowerCase()}`
        : `→ ${label(task.instrument)} incoming`
      : "";
    if (chip !== chipKey) {
      chipKey = chip;
      drawChip(chip);
    }
    chipP.material.opacity = chip ? hudAlpha : 0;
    chipP.mesh.visible = !!chip;
  }

  // keep the steps plane's top edge pinned while its height follows the content
  function stepsLayoutFix(frac) {
    const halfH = HUD_D * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const m = 0.04 * halfH;
    const full = stepsP.mesh.scale.x / stepsP.aspect; // height for the whole canvas
    const fullClamped = Math.min(full, 2 * halfH - 2 * m);
    const h = fullClamped * frac;
    stepsP.mesh.scale.y = h;
    stepsP.mesh.position.y = halfH - m - h / 2;
  }

  function tick(dt) {
    try {
      elapsed += dt;
      tickCamera(dt);
      tickPointer();
      tickHint(dt);
      tickHud(dt);
      tickMarkers(dt);
    } catch (e) {
      if (!tick._warned) {
        tick._warned = true;
        console.warn("[or] ar tick failed", e);
      }
    }
  }

  // ---------------------------------------------------------------- update
  function update(state) {
    lastState = state;
    apply(state);
  }

  function apply(state) {
    try {
      const ar = state?.ar || {};
      const o = override || {};
      const surgeon = (o.view !== undefined ? o.view : ar.view) === "surgeon";
      if (surgeon !== wantSurgeon) {
        wantSurgeon = surgeon;
        if (surgeon) enterSurgeon();
        else leaveSurgeon();
      }

      const p = { ...(ar.panels || {}), ...(o.panels || {}) };
      panelsWanted = {
        steps: p.steps !== false,
        scan: p.scan !== false,
        diagram: p.diagram !== false,
      };

      const raw = Math.round(Number(o.stepIndex !== undefined ? o.stepIndex : state?.procedure?.stepIndex));
      const idx = steps.length ? Math.min(steps.length - 1, Math.max(0, Number.isFinite(raw) ? raw : 0)) : 0;
      if (idx !== stepIndex) {
        stepIndex = idx;
        stepsDirty = true;
        diagDirty = true;
      }

      const t = state?.robot?.currentTask;
      task = t && t.instrument ? { action: t.action, instrument: t.instrument } : null;

      const loc = {};
      for (const [k, v] of Object.entries(state?.instruments || {})) loc[k] = v?.location;
      instLoc = loc;

      const v = state?.viewer || {};
      const s = v.studyId != null ? studies.get(String(v.studyId)) || null : null;
      const n = Array.isArray(s?.slices) ? s.slices.length : 0;
      const si = Math.round(Number(v.sliceIndex));
      const clamped = Math.min(Math.max(0, n - 1), Math.max(0, Number.isFinite(si) ? si : 0));
      const key = `${s ? s.id : ""}|${clamped}`;
      if (key !== viewerKey) {
        viewerKey = key;
        study = s;
        sliceIdx = clamped;
        scanDirty = true;
        if (s && String(s.modality || "").toUpperCase() === "CT") imagesFor(s);
      }
    } catch (e) {
      console.warn("[or] ar update failed", e);
    }
  }

  function setOverride(o) {
    try {
      override = o && typeof o === "object" ? { ...o } : null;
      suggestedOverride = override && "suggested" in override ? override.suggested || null : undefined;
      tagKey = "";
      apply(lastState || {});
    } catch (e) {
      console.warn("[or] ar setOverride failed", e);
    }
  }

  return {
    update,
    tick,
    setOverride,
    setInteraction: (i) => (interaction = i || null),
    isSurgeonView: () => phase === "surgeon",
    getLook: () => ({ phase, yaw: THREE.MathUtils.radToDeg(look.yaw), pitch: THREE.MathUtils.radToDeg(look.basePitch + look.pitch), fov: look.fov }),
    hud, // camera-parented group; add-on panels go here at z = -layout.d
    getHudAlpha: () => hudAlpha,
    getLayout: () => (hud.visible ? layoutInfo : null),
  };
}
