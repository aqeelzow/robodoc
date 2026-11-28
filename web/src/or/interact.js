import * as THREE from "three";
import { LABELS } from "./constants.js";

// In-world interaction for the surgeon's view: cursor picking against meshes tagged
// with userData.target, a hover tooltip + highlight, clicks routed to a provider
// (the scenario runner), gaze ("looked at") tests from the view center, a center
// progress ring and small world-space tags.
//
// Keys: patient.js tags its own meshes (field, bleed, cysticArtery, cysticDuct,
// gallbladder, liver, face); this module tags tray, instrument:<name>,
// vitalsMonitor, imagingMonitor and robot. setAlias() remaps a key while a
// scenario runs (e.g. instrument:forceps -> retained).

export const PATIENT_KEYS = ["field", "bleed", "cysticArtery", "cysticDuct", "gallbladder", "liver", "face"];

const NAMES = {
  field: "Surgical field",
  bleed: "Bleeding vessel",
  cysticArtery: "Cystic artery",
  cysticDuct: "Cystic duct",
  gallbladder: "Gallbladder",
  liver: "Liver",
  face: "Patient",
  tray: "Instrument tray",
  vitalsMonitor: "Vitals monitor",
  imagingMonitor: "Imaging monitor",
  robot: "Robot arm",
  retained: "Forceps (inside the patient!)",
};

export function targetName(key) {
  if (!key) return "";
  if (NAMES[key]) return NAMES[key];
  if (key.startsWith("instrument:")) {
    const n = key.slice(11);
    return LABELS[n] || n.replace(/_/g, " ");
  }
  return key;
}

const GAZE_DEG = 12;
const GAZE_COS = Math.cos(THREE.MathUtils.degToRad(GAZE_DEG));
const GAZE_REFRESH_S = 0.08;
const OCCLUDE_TOL = 0.07; // a hit this close in front of the target still counts (bowel around a retained instrument)

function tagTree(obj, key) {
  if (!obj) return;
  obj.traverse((o) => {
    o.userData.target = key;
  });
}

function shown(o) {
  for (let p = o; p; p = p.parent) if (p.visible === false) return false;
  return true;
}

function pickable(o) {
  if (!o.isMesh || o.userData.isHl) return false;
  if (o.layers && !o.layers.isEnabled(0)) return false; // patient.js hides parts by disabling layer 0
  const ms = Array.isArray(o.material) ? o.material : [o.material];
  for (const m of ms) {
    if (!m) continue;
    if (m.depthTest === false) return false; // HUD / markers / overlays
    if (m.transparent && m.opacity < 0.05) return false;
    if (m.visible === false) return false;
  }
  return shown(o);
}

function rawKey(o) {
  for (let p = o; p; p = p.parent) if (p.userData && p.userData.target) return p.userData.target;
  return null;
}

/**
 * @param {object} opts
 * @param {object} opts.stage      createStage() result (scene, camera, renderer, patient?)
 * @param {object} opts.instruments createInstruments() result
 * @param {object} [opts.arm]       createArm() result (root is tagged "robot")
 * @param {THREE.Object3D[]} [opts.monitorRoots] wall imaging monitor objects
 * @param {HTMLElement} opts.containerEl
 */
export function createInteraction({ stage, instruments, arm, monitorRoots = [], containerEl } = {}) {
  const { scene, camera, renderer } = stage;
  const dom = renderer?.domElement;

  // ---------------------------------------------------------------- tagging
  try {
    tagTree(instruments?.tray, "tray");
    for (const [name, m] of Object.entries(instruments?.meshes || {})) tagTree(m, "instrument:" + name);
    let screen = stage.anesthesiaScreen || null;
    if (!screen) scene.traverse((o) => { if (!screen && o.name === "anesthesiaScreen") screen = o; });
    if (screen) tagTree(screen.parent || screen, "vitalsMonitor");
    for (const r of monitorRoots) tagTree(r, "imagingMonitor");
    tagTree(arm?.root, "robot");
  } catch (e) {
    console.warn("[or] interact tagging failed", e);
  }

  // Objects that never block or receive picks: the HUD (camera children) and the surgeon figure.
  const surgeonRoot = stage.surgeonHead?.parent || null;
  function pickRoots() {
    return scene.children.filter((c) => c !== camera && c !== surgeonRoot && !c.isLight && c.name !== "arOverlay");
  }

  let alias = {};
  const resolve = (raw) => (raw && alias[raw] ? alias[raw] : raw);
  const keyOf = (o) => resolve(rawKey(o));

  const raycaster = new THREE.Raycaster();
  raycaster.camera = camera;
  const hits = [];
  /** First pickable hit along a ray from the camera through ndc; {key, object, point, distance} or null. */
  function castNdc(ndc) {
    raycaster.setFromCamera(ndc, camera);
    return firstHit();
  }
  function firstHit() {
    hits.length = 0;
    raycaster.intersectObjects(pickRoots(), true, hits);
    for (const h of hits) {
      if (!pickable(h.object)) continue;
      return { key: keyOf(h.object), object: h.object, point: h.point, distance: h.distance };
    }
    return null;
  }

  // registry: key -> meshes (rebuilt lazily; meshes get reparented and patient parts toggle)
  let registry = new Map();
  let registryAge = Infinity;
  function rebuildRegistry() {
    registry = new Map();
    scene.traverse((o) => {
      if (!o.isMesh || o.userData.isHl) return;
      const k = keyOf(o);
      if (!k) return;
      let list = registry.get(k);
      if (!list) registry.set(k, (list = []));
      list.push(o);
    });
    registryAge = 0;
  }
  function meshesFor(key) {
    if (registryAge > 0.5) rebuildRegistry();
    if (key.endsWith(":*")) {
      const pre = key.slice(0, -1);
      const out = [];
      for (const [k, list] of registry) if (k.startsWith(pre)) out.push(...list);
      return out;
    }
    return registry.get(key) || [];
  }

  // ---------------------------------------------------------------- gaze
  const gazePoints = new Map(); // key -> Vector3 | () => Vector3
  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  const fwd = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const center = new THREE.Vector3();

  function targetCenter(key, out) {
    const gp = gazePoints.get(key);
    if (gp) return out.copy(typeof gp === "function" ? gp() : gp);
    box.makeEmpty();
    for (const m of meshesFor(key)) {
      if (!pickable(m)) continue;
      tmpBox.setFromObject(m);
      box.union(tmpBox);
    }
    if (box.isEmpty()) return null;
    return box.getCenter(out);
  }

  const matches = (key, k) => !!key && (k === key || (k.endsWith(":*") && key.startsWith(k.slice(0, -1))));
  let centerHit = null;
  let centerAge = Infinity;
  const gazeCache = new Map(); // keys string -> { at, v }
  let clock = 0;

  /** True when any of `keys` is near the view center and visible (see module comment). */
  function gazeOn(keys) {
    if (!enabled || !keys?.length) return false;
    const ck = keys.join("|");
    const c = gazeCache.get(ck);
    if (c && clock - c.at < GAZE_REFRESH_S) return c.v;
    let v = false;
    try {
      if (centerAge >= GAZE_REFRESH_S) {
        centerHit = castNdc({ x: 0, y: 0 });
        centerAge = 0;
      }
      if (centerHit && keys.some((k) => matches(centerHit.key, k))) v = true;
      else {
        camera.getWorldPosition(camPos);
        camera.getWorldDirection(fwd);
        for (const k of keys) {
          if (!targetCenter(k, center)) continue;
          dir.subVectors(center, camPos);
          const dist = dir.length();
          if (dist < 1e-4) continue;
          dir.divideScalar(dist);
          if (dir.dot(fwd) < GAZE_COS) continue;
          raycaster.set(camPos, dir);
          const h = firstHit();
          if (!h || matches(h.key, k) || h.distance >= dist - OCCLUDE_TOL) {
            v = true;
            break;
          }
        }
      }
    } catch (e) {
      if (!gazeOn._warned) {
        gazeOn._warned = true;
        console.warn("[or] gaze test failed", e);
      }
    }
    gazeCache.set(ck, { at: clock, v });
    return v;
  }

  // ---------------------------------------------------------------- highlight
  const hlMat = new THREE.MeshBasicMaterial({
    color: 0x5ee6ff,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });
  const hlCopies = new Map(); // mesh -> overlay mesh
  let hlKey = null;
  function setHighlight(key, on) {
    if (!key) return;
    try {
      if (PATIENT_KEYS.includes(key)) {
        stage.patient?.setHighlight?.(key, on);
        return;
      }
      for (const m of meshesFor(key)) {
        let c = hlCopies.get(m);
        if (!c && on) {
          if (!m.geometry) continue;
          c = new THREE.Mesh(m.geometry, hlMat);
          c.userData.isHl = true;
          c.renderOrder = (m.renderOrder || 0) + 1;
          c.raycast = () => {};
          m.add(c);
          hlCopies.set(m, c);
        }
        if (c) c.visible = !!on;
      }
      if (!on) for (const c of hlCopies.values()) c.visible = false; // meshes may have been retagged
    } catch (e) {
      console.warn("[or] highlight failed", e);
    }
  }

  // ---------------------------------------------------------------- DOM: tooltip, ring
  const tip = document.createElement("div");
  Object.assign(tip.style, {
    position: "absolute",
    zIndex: "16",
    pointerEvents: "none",
    display: "none",
    maxWidth: "300px",
    padding: "7px 10px",
    borderRadius: "8px",
    background: "rgba(4,30,40,0.88)",
    border: "1px solid rgba(94,230,255,0.55)",
    color: "#eefaff",
    font: "500 12.5px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    lineHeight: "1.35",
    boxShadow: "0 4px 14px rgba(0,0,0,0.35)",
    whiteSpace: "normal",
  });
  const ring = document.createElement("div");
  Object.assign(ring.style, {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: "46px",
    height: "46px",
    marginLeft: "-23px",
    marginTop: "-23px",
    zIndex: "16",
    pointerEvents: "none",
    display: "none",
  });
  ring.innerHTML =
    '<svg viewBox="0 0 46 46" width="46" height="46">' +
    '<circle cx="23" cy="23" r="18" fill="none" stroke="rgba(4,30,40,0.55)" stroke-width="6"/>' +
    '<circle cx="23" cy="23" r="18" fill="none" stroke="rgba(94,230,255,0.25)" stroke-width="3"/>' +
    '<circle class="arc" cx="23" cy="23" r="18" fill="none" stroke="#5ee6ff" stroke-width="3.5" stroke-linecap="round" ' +
    'transform="rotate(-90 23 23)" stroke-dasharray="113.1" stroke-dashoffset="113.1"/>' +
    '<circle cx="23" cy="23" r="2" fill="rgba(94,230,255,0.8)"/></svg>';
  const arc = ring.querySelector(".arc");
  try {
    containerEl?.appendChild(tip);
    containerEl?.appendChild(ring);
  } catch {
    /* ignore */
  }

  let ringP = 0;
  let ringHold = 0;
  /** p in 0..1 shows the center ring; null/0 hides it. A full ring holds briefly. */
  function setGazeProgress(p) {
    const v = Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
    if (v >= 1) ringHold = 0.4;
    ringP = v;
  }
  function drawRing(dt) {
    ringHold = Math.max(0, ringHold - dt);
    const v = ringHold > 0 ? 1 : ringP;
    const on = enabled && v > 0;
    ring.style.display = on ? "block" : "none";
    if (on) {
      arc.setAttribute("stroke-dashoffset", String(113.1 * (1 - v)));
      arc.setAttribute("stroke", v >= 1 ? "#3ecf7a" : "#5ee6ff");
    }
  }

  // ---------------------------------------------------------------- world tags
  const tags = new Map(); // id -> { sprite, text, pos }
  function makeTagSprite() {
    const canvas = document.createElement("canvas");
    canvas.width = 360;
    canvas.height = 72;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.22, 0.044, 1);
    sprite.renderOrder = 1002;
    sprite.raycast = () => {};
    scene.add(sprite);
    return { sprite, canvas, tex };
  }
  /** Floating world label: setTag(id, text, Vector3 | () => Vector3, { color }); text null removes it. */
  function setTag(id, text, pos, opts = {}) {
    let t = tags.get(id);
    if (!text) {
      if (t) {
        scene.remove(t.sprite);
        t.tex.dispose();
        t.sprite.material.dispose();
        tags.delete(id);
      }
      return;
    }
    if (!t) {
      t = makeTagSprite();
      tags.set(id, t);
    }
    t.pos = pos;
    const col = opts.color || "#ffbf47";
    if (t.text !== text || t.col !== col) {
      t.text = text;
      t.col = col;
      const c = t.canvas.getContext("2d");
      c.clearRect(0, 0, 360, 72);
      c.font = "700 30px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
      const w = Math.min(354, c.measureText(text).width + 40);
      const x = (360 - w) / 2;
      c.beginPath();
      c.roundRect ? c.roundRect(x, 6, w, 60, 30) : c.rect(x, 6, w, 60);
      c.fillStyle = "rgba(40,24,4,0.85)";
      c.fill();
      c.strokeStyle = col;
      c.lineWidth = 3;
      c.stroke();
      c.fillStyle = col;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(text, 180, 37);
      t.tex.needsUpdate = true;
    }
  }
  function tickTags() {
    for (const t of tags.values()) {
      const p = typeof t.pos === "function" ? t.pos() : t.pos;
      if (p) t.sprite.position.copy(p);
      t.sprite.position.y += 0.004 * Math.sin(clock * 2);
      t.sprite.visible = enabled;
    }
  }

  // ---------------------------------------------------------------- hover + click
  let enabled = false;
  let provider = null; // { describe(key) -> {name?, action?, allowed?, why?} | null, click(key) -> {ok, message} }
  let pointer = null; // { x, y } client coords
  let hover = null; // { key }
  let tipText = "";
  let flash = null; // { text, t }

  function toNdc(cx, cy) {
    const r = dom.getBoundingClientRect();
    return { x: ((cx - r.left) / r.width) * 2 - 1, y: -((cy - r.top) / r.height) * 2 + 1 };
  }

  function describe(key) {
    let d = null;
    try {
      d = provider?.describe?.(key) || null;
    } catch {
      d = null;
    }
    return { name: d?.name || targetName(key), action: d?.action || "", allowed: d?.allowed !== false, why: d?.why || "" };
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  }

  function renderTip() {
    if (!enabled || !pointer || (!hover && !flash)) {
      if (tip.style.display !== "none") tip.style.display = "none";
      tipText = "";
      return;
    }
    let html = "";
    if (hover) {
      const d = describe(hover.key);
      html = `<div style="font-weight:700;color:#5ee6ff">${esc(d.name)}</div>`;
      if (d.action) html += `<div>Click: ${esc(d.action)}</div>`;
      if (d.action && !d.allowed && d.why) html += `<div style="color:#ffbf47;font-weight:600">${esc(d.why)}</div>`;
    }
    if (flash) html += `<div style="color:${flash.ok ? "#3ecf7a" : "#ffbf47"};font-weight:700;margin-top:2px">${esc(flash.text)}</div>`;
    if (html !== tipText) {
      tipText = html;
      tip.innerHTML = html;
    }
    const r = containerEl.getBoundingClientRect();
    let x = pointer.x - r.left + 16;
    let y = pointer.y - r.top + 18;
    tip.style.display = "block";
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    if (x + w > r.width - 8) x = pointer.x - r.left - w - 12;
    if (y + h > r.height - 8) y = pointer.y - r.top - h - 12;
    tip.style.left = `${Math.max(4, x)}px`;
    tip.style.top = `${Math.max(4, y)}px`;
  }

  function setHover(key) {
    const prev = hover?.key || null;
    if (prev === key) return;
    if (hlKey) setHighlight(hlKey, false);
    hlKey = null;
    hover = key ? { key } : null;
    if (key) {
      setHighlight(key, true);
      hlKey = key;
    }
  }

  let pointerDirty = false;
  let lastHoverAt = -1;
  function setPointer(cx, cy) {
    if (cx == null) {
      pointer = null;
      setHover(null);
    } else {
      pointer = { x: cx, y: cy };
      pointerDirty = true;
    }
  }

  // Patient targets are a few cm across: if the exact ray hits nothing tagged (or only the
  // generic "field"), look for a more specific target within ~16px of the cursor.
  const FUZZ = [];
  for (const r of [7, 14]) for (let i = 0; i < 8; i++) FUZZ.push([r * Math.cos((i * Math.PI) / 4), r * Math.sin((i * Math.PI) / 4)]);
  // Prefers a target the scenario can act on right now; otherwise any specific target.
  function hasAction(key) {
    try {
      return !!provider?.describe?.(key)?.action;
    } catch {
      return false;
    }
  }
  function pickAt(cx, cy) {
    const h = castNdc(toNdc(cx, cy));
    if (h?.key && hasAction(h.key)) return h;
    let specific = h?.key && h.key !== "field" ? h : null;
    for (const [dx, dy] of FUZZ) {
      const f = castNdc(toNdc(cx + dx, cy + dy));
      if (!f?.key || f.key === h?.key) continue;
      if (hasAction(f.key)) return f;
      if (!specific && f.key !== "field") specific = f;
    }
    return specific || h;
  }

  function updateHover() {
    if (!enabled || !pointer) {
      setHover(null);
      return;
    }
    const h = pickAt(pointer.x, pointer.y);
    setHover(h?.key || null);
  }

  function click(cx, cy) {
    if (!enabled) return null;
    setPointer(cx, cy);
    updateHover();
    pointerDirty = false;
    const key = hover?.key;
    if (!key) return null;
    let res = null;
    try {
      res = provider?.click?.(key) || null;
    } catch (e) {
      console.warn("[or] click failed", e);
    }
    if (res?.message) flash = { text: res.message, ok: !!res.ok, t: 1.6 };
    return res;
  }

  function setEnabled(on) {
    on = !!on;
    if (on === enabled) return;
    enabled = on;
    if (!on) {
      setHover(null);
      flash = null;
      ringP = 0;
      ringHold = 0;
    }
  }

  function tick(dt) {
    try {
      clock += dt;
      registryAge += dt;
      centerAge += dt;
      if (flash) {
        flash.t -= dt;
        if (flash.t <= 0) flash = null;
      }
      // hover follows the cursor and the moving scene; at most one ray per frame
      const since = clock - lastHoverAt;
      if (enabled && pointer && ((pointerDirty && since >= 0.05) || since >= 0.12)) {
        pointerDirty = false;
        lastHoverAt = clock;
        updateHover();
      }
      renderTip();
      drawRing(dt);
      tickTags();
    } catch (e) {
      if (!tick._warned) {
        tick._warned = true;
        console.warn("[or] interact tick failed", e);
      }
    }
  }

  return {
    tick,
    setEnabled,
    isEnabled: () => enabled,
    setProvider: (p) => (provider = p || null),
    setPointer,
    click,
    hoverKey: () => hover?.key || null,
    gazeOn,
    setGazeProgress,
    setGazePoint: (key, p) => (p ? gazePoints.set(key, p) : gazePoints.delete(key)),
    setAlias: (map) => {
      if (hlKey) setHighlight(hlKey, false);
      hlKey = null;
      hover = null;
      alias = map && typeof map === "object" ? { ...map } : {};
      registryAge = Infinity;
    },
    setTag,
    clearTags: () => {
      for (const id of [...tags.keys()]) setTag(id, null);
    },
    pickNdc: castNdc, // for tests/debugging
  };
}
