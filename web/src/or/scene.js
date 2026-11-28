import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import {
  TABLE,
  SURGEON,
  HANDOFF_POINT,
  CAMERA as BASE_CAMERA,
  TRAY,
  COLORS,
} from "./constants.js";
import { buildRoom, buildTableFurniture } from "./room.js";
import { createPatient } from "./patient.js";

// Locally tuned framing (constants.js CAMERA is left untouched). Projected with
// a three.js camera at the real panel aspect (~1056x800): tray, robot base and
// arm, table, patient and surgeon all land inside +-0.68 NDC (>=15% margin).
// The stock camera fit too but put the surgeon's feet at -0.83 NDC, nearly
// clipped; pulling back/up a bit and aiming lower centers the content.
const CAMERA = {
  position: { x: 2.7, y: 2.3, z: 2.7 },
  target: { x: 0.4, y: 0.8, z: -0.3 },
  fov: BASE_CAMERA.fov,
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...opts });
}

function mesh(geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function buildTable(scene) {
  const g = new THREE.Group();
  buildTableFurniture(g);

  scene.add(g);
  return g;
}

function buildSurgicalLight(scene) {
  const y = 2.7;
  // lamp head + boom are built in room.js (buildRoom, lightY = 2.7)
  const spot = new THREE.SpotLight(0xfff6ea, 60, 8, 0.6, 0.5, 1.6);
  spot.position.set(0, y - 0.05, 0);
  spot.target.position.set(0, TABLE.topY, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(2048, 2048);
  spot.shadow.bias = -0.0005;
  scene.add(spot, spot.target);
  return spot;
}

function buildSurgeon(scene) {
  const g = new THREE.Group();
  const scrubs = mat(COLORS.scrubs, { roughness: 0.8 });
  const bodyR = 0.17;
  const bodyH = 0.9; // cylinder portion
  g.add(mesh(new THREE.CapsuleGeometry(bodyR, bodyH, 6, 16), scrubs, 0, 0.95, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.34, 14), scrubs, 0, 0.17, 0));
  // head
  const head = mesh(new THREE.SphereGeometry(0.11, 20, 16), mat(COLORS.patientSkin, { roughness: 0.6 }), 0, 1.68, 0);
  g.add(head);
  // cap and mask (front is -z, toward the table)
  g.add(mesh(new THREE.SphereGeometry(0.115, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), scrubs, 0, 1.69, 0));
  g.add(mesh(new THREE.BoxGeometry(0.12, 0.07, 0.04), mat(0xf2f6f7), 0, 1.65, -0.095));
  // AR glasses: dark frame + translucent cyan lenses on the face (-z)
  const frameMat = mat(0x14181c, { roughness: 0.4 });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0x66e8ff, emissive: 0x1aa8c8, emissiveIntensity: 0.6,
    transparent: true, opacity: 0.45, roughness: 0.1,
  });
  g.add(mesh(new THREE.BoxGeometry(0.2, 0.014, 0.02), frameMat, 0, 1.715, -0.1));
  for (const s of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(0.085, 0.045, 0.008), lensMat, s * 0.05, 1.695, -0.106));
    g.add(mesh(new THREE.BoxGeometry(0.01, 0.01, 0.12), frameMat, s * 0.1, 1.71, -0.04));
  }
  // eye-level anchor for the surgeon's view camera
  const surgeonHead = new THREE.Object3D();
  surgeonHead.position.set(0, 1.7, -0.08);
  g.add(surgeonHead);
  g.userData.surgeonHead = surgeonHead;
  // arms: upper arm + forearm bent forward at the elbow, gloved hands.
  // Surgeon faces -z. Right hand (+x side) is at HANDOFF_POINT, palm up; left
  // hand rests forward over the drape. Anchors sit at each hand's grip point.
  const glove = mat(0xcfe0ee, { roughness: 0.5 });
  const o = SURGEON.position;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const handR = V3(HANDOFF_POINT.x - o.x, HANDOFF_POINT.y - o.y, HANDOFF_POINT.z - o.z);
  const handL = V3(0.12 - o.x, 1.16 - o.y, 0.32 - o.z);
  const limb = (r, a, b, m) => {
    const d = b.clone().sub(a);
    const c = mesh(new THREE.CapsuleGeometry(r, Math.max(0.001, d.length() - 2 * r), 4, 10), m);
    c.position.lerpVectors(a, b, 0.5);
    c.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize());
    return c;
  };
  const arms = [
    { name: "surgeonHandR", shoulder: V3(0.2, 1.42, -0.02), elbow: V3(0.27, 1.18, -0.14), hand: handR },
    { name: "surgeonHandL", shoulder: V3(-0.2, 1.42, -0.02), elbow: V3(-0.27, 1.2, -0.2), hand: handL },
  ];
  for (const a of arms) {
    g.add(limb(0.045, a.shoulder, a.elbow, scrubs));
    g.add(mesh(new THREE.SphereGeometry(0.045, 12, 10), scrubs, a.elbow.x, a.elbow.y, a.elbow.z));
    const dir = a.hand.clone().sub(a.elbow).normalize();
    g.add(limb(0.036, a.elbow, a.hand.clone().addScaledVector(dir, -0.05), scrubs)); // ends at the wrist
    const hand = mesh(new THREE.SphereGeometry(1, 14, 10), glove);
    hand.scale.set(0.045, 0.02, 0.058);
    hand.position.copy(a.hand).y -= 0.018;
    g.add(hand);
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.014, 0.03), glove, a.hand.x, a.hand.y - 0.016, a.hand.z - 0.05)); // fingers
    const anchor = new THREE.Object3D();
    anchor.name = a.name;
    anchor.position.copy(a.hand);
    anchor.rotation.x = -0.45; // held tool points forward (-z) and a little down
    g.add(anchor);
  }
  g.position.set(SURGEON.position.x, SURGEON.position.y, SURGEON.position.z);
  scene.add(g);
  return g;
}

function buildHandoffMarker(scene) {
  const marker = new THREE.Group();
  marker.position.set(HANDOFF_POINT.x, HANDOFF_POINT.y, HANDOFF_POINT.z);
  const ringMat = new THREE.MeshStandardMaterial({
    color: COLORS.handoff,
    emissive: COLORS.handoff,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.9,
  });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.006, 12, 40), ringMat);
  ring.rotation.x = Math.PI / 2;
  const discMat = new THREE.MeshBasicMaterial({
    color: COLORS.handoff,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.065, 32), discMat);
  disc.rotation.x = -Math.PI / 2;
  marker.add(ring, disc);
  const glow = new THREE.PointLight(COLORS.handoff, 0.3, 1.2);
  marker.add(glow);
  scene.add(marker);

  let active = false;
  let t = 0;
  marker.setActive = (on) => {
    active = !!on;
  };
  marker.userData.update = (dt) => {
    t += dt;
    if (active) {
      const p = 0.5 + 0.5 * Math.sin(t * 6);
      ringMat.emissiveIntensity = 1.5 + 2 * p;
      discMat.opacity = 0.3 + 0.3 * p;
      glow.intensity = 1.2 + 1.5 * p;
      marker.scale.setScalar(1 + 0.18 * p);
    } else {
      const p = 0.5 + 0.5 * Math.sin(t * 1.5);
      ringMat.emissiveIntensity = 0.4 + 0.2 * p;
      discMat.opacity = 0.12 + 0.06 * p;
      glow.intensity = 0.2;
      marker.scale.setScalar(1);
    }
  };
  return marker;
}

export function createStage(containerEl) {
  if (getComputedStyle(containerEl).position === "static") {
    containerEl.style.position = "relative";
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf1f2f0);

  const w0 = Math.max(1, containerEl.clientWidth);
  const h0 = Math.max(1, containerEl.clientHeight);

  const camera = new THREE.PerspectiveCamera(CAMERA.fov, w0 / h0, 0.05, 50);
  camera.position.set(CAMERA.position.x, CAMERA.position.y, CAMERA.position.z);

  let lowfx = false;
  try {
    lowfx = new URLSearchParams(window.location.search).has("lowfx");
  } catch {
    /* ignore */
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(lowfx ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = !lowfx;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(w0, h0);
  renderer.domElement.style.display = "block";
  containerEl.appendChild(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.setSize(w0, h0);
  const ld = labelRenderer.domElement;
  ld.style.position = "absolute";
  ld.style.top = "0";
  ld.style.left = "0";
  ld.style.pointerEvents = "none";
  containerEl.appendChild(ld);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(CAMERA.target.x, CAMERA.target.y, CAMERA.target.z);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.update();

  // lighting
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0xd8c8b4, 1.25));
  scene.add(new THREE.AmbientLight(0xffffff, 0.35));
  const fill = new THREE.DirectionalLight(0xfff4e6, 0.7);
  fill.position.set(3, 4, 4);
  scene.add(fill);

  buildRoom(scene);
  buildTable(scene);
  const patient = createPatient(scene);
  const spot = buildSurgicalLight(scene);
  const surgeonGroup = buildSurgeon(scene);
  const surgeonHead = surgeonGroup.userData.surgeonHead;
  const handoffMarker = buildHandoffMarker(scene);

  const callbacks = new Set();
  function onFrame(cb) {
    callbacks.add(cb);
    return () => callbacks.delete(cb);
  }
  onFrame((dt) => handoffMarker.userData.update(dt));
  onFrame((dt) => patient.tick(dt));

  function disableShadows() {
    if (!renderer.shadowMap.enabled) return;
    renderer.shadowMap.enabled = false;
    spot.castShadow = false;
    scene.traverse((o) => {
      const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of ms) m.needsUpdate = true;
    });
  }
  if (lowfx) disableShadows();

  // auto-detect slow GPUs: average frame time over the first ~3s
  let perfTime = 0;
  let perfFrames = 0;
  let perfDone = lowfx;
  let perfSkip = 5; // ignore warm-up frames (shader compile)
  function perfSample(rawDt) {
    if (perfDone) return;
    if (perfSkip > 0) {
      perfSkip--;
      return;
    }
    perfTime += rawDt;
    perfFrames++;
    if (perfTime >= 3) {
      perfDone = true;
      const avgMs = (perfTime / perfFrames) * 1000;
      if (avgMs > 22) {
        disableShadows();
        console.info(`[or] avg frame ${avgMs.toFixed(1)}ms > 22ms, shadows turned off`);
      }
    }
  }

  // camera focus drift: "tray" nudges target/camera toward the tray-handoff
  // midpoint, "default" returns. Cancelled if the user starts orbiting.
  const defTarget = new THREE.Vector3(CAMERA.target.x, CAMERA.target.y, CAMERA.target.z);
  const defPos = new THREE.Vector3(CAMERA.position.x, CAMERA.position.y, CAMERA.position.z);
  const focusPoint = new THREE.Vector3(
    (TRAY.center.x + HANDOFF_POINT.x) / 2,
    (TRAY.center.y + HANDOFF_POINT.y) / 2,
    (TRAY.center.z + HANDOFF_POINT.z) / 2
  );
  const trayDelta = focusPoint.clone().sub(defTarget).multiplyScalar(0.35);
  const trayTarget = defTarget.clone().add(trayDelta);
  const trayPos = defPos.clone().add(trayDelta.clone().multiplyScalar(0.6));
  const drift = { active: false, t: 0, dur: 1.2, fromT: new THREE.Vector3(), toT: new THREE.Vector3(), fromP: new THREE.Vector3(), toP: new THREE.Vector3() };
  controls.addEventListener("start", () => {
    drift.active = false;
  });
  let focusMode = "default";
  function setCameraFocus(mode) {
    if (mode === focusMode) return; // repeated calls (e.g. every update while stopped) must not yank the camera
    focusMode = mode;
    const tray = mode === "tray";
    drift.fromT.copy(controls.target);
    drift.fromP.copy(camera.position);
    drift.toT.copy(tray ? trayTarget : defTarget);
    drift.toP.copy(tray ? trayPos : defPos);
    drift.t = 0;
    drift.active = true;
  }
  onFrame((dt) => {
    if (!drift.active) return;
    drift.t = Math.min(1, drift.t + dt / drift.dur);
    const k = drift.t * drift.t * (3 - 2 * drift.t); // smoothstep
    controls.target.lerpVectors(drift.fromT, drift.toT, k);
    camera.position.lerpVectors(drift.fromP, drift.toP, k);
    if (drift.t >= 1) drift.active = false;
  });

  function resize() {
    const w = Math.max(1, containerEl.clientWidth);
    const h = Math.max(1, containerEl.clientHeight);
    renderer.setSize(w, h);
    labelRenderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(containerEl);

  const clock = new THREE.Clock();
  let raf = 0;
  let running = true;
  function loop() {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    const rawDt = clock.getDelta();
    perfSample(rawDt);
    const dt = Math.min(rawDt, 0.1);
    for (const cb of [...callbacks]) cb(dt);
    controls.update();
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
  }
  loop();

  function dispose() {
    running = false;
    cancelAnimationFrame(raf);
    observer.disconnect();
    controls.dispose();
    callbacks.clear();
    renderer.dispose();
    renderer.domElement.remove();
    ld.remove();
  }

  return { scene, camera, renderer, controls, onFrame, handoffMarker, surgeonHead, patient, setCameraFocus, dispose };
}
