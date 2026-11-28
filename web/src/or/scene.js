import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import {
  TABLE,
  PATIENT,
  SURGEON,
  HANDOFF_POINT,
  CAMERA as BASE_CAMERA,
  TRAY,
  COLORS,
} from "./constants.js";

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

function buildRoom(scene) {
  // floor
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 6), mat(COLORS.floor, { roughness: 0.85 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0.5, 0, 0.2);
  floor.receiveShadow = true;
  scene.add(floor);

  // back wall (behind, -z)
  const back = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 3.2), mat(COLORS.wall, { roughness: 0.9 }));
  back.position.set(0.5, 1.6, -2.8);
  back.receiveShadow = true;
  scene.add(back);

  // left wall (-x), faces +x
  const left = new THREE.Mesh(new THREE.PlaneGeometry(6, 3.2), mat(COLORS.wall, { roughness: 0.9 }));
  left.rotation.y = Math.PI / 2;
  left.position.set(-3.25, 1.6, 0.2);
  left.receiveShadow = true;
  scene.add(left);
}

function buildTable(scene) {
  const g = new THREE.Group();
  const metal = mat(COLORS.table, { metalness: 0.5, roughness: 0.45 });
  const topThick = 0.08;
  g.add(mesh(new THREE.BoxGeometry(TABLE.length, topThick, TABLE.width), metal,
    TABLE.center.x, TABLE.topY - topThick / 2, TABLE.center.z));
  // pedestal + base
  g.add(mesh(new THREE.CylinderGeometry(0.09, 0.11, TABLE.topY - topThick - 0.06, 20), metal,
    TABLE.center.x, 0.06 + (TABLE.topY - topThick - 0.06) / 2, TABLE.center.z));
  g.add(mesh(new THREE.BoxGeometry(1.1, 0.06, 0.6), metal, TABLE.center.x, 0.03, TABLE.center.z));

  // patient: skin body (head toward -x) under a drape
  const skin = mat(COLORS.patientSkin, { roughness: 0.6 });
  const bodyLen = PATIENT.feetX - PATIENT.headX;
  const cx = (PATIENT.headX + PATIENT.feetX) / 2;
  const bodyR = 0.12;
  const body = mesh(new THREE.CapsuleGeometry(bodyR, bodyLen - 2 * bodyR, 6, 16), skin,
    cx, TABLE.topY + bodyR, TABLE.center.z);
  body.rotation.z = Math.PI / 2;
  body.scale.set(1, 1, 1.5); // after rotation, local z stays world z: wider across the table
  g.add(body);
  g.add(mesh(new THREE.SphereGeometry(0.11, 20, 16), skin,
    PATIENT.headX - 0.05, TABLE.topY + 0.12, TABLE.center.z));

  // drape: from shoulders to feet, top at PATIENT.topY
  const drapeX0 = PATIENT.headX + 0.4;
  const drapeLen = PATIENT.feetX + 0.05 - drapeX0;
  const drapeH = PATIENT.topY - TABLE.topY;
  const drapeMat = mat(COLORS.drape, { roughness: 0.9 });
  g.add(mesh(new THREE.BoxGeometry(drapeLen, drapeH, 0.5), drapeMat,
    drapeX0 + drapeLen / 2, TABLE.topY + drapeH / 2, TABLE.center.z));
  scene.add(g);
  return g;
}

function buildSurgicalLight(scene) {
  const g = new THREE.Group();
  const y = 2.7;
  const metal = mat(0xb8c0c6, { metalness: 0.6, roughness: 0.4 });
  g.add(mesh(new THREE.CylinderGeometry(0.02, 0.02, 3.2 - y + 0.2, 8), metal, 0, y + (3.2 - y + 0.2) / 2, 0));
  const disc = mesh(
    new THREE.CylinderGeometry(0.32, 0.36, 0.06, 32),
    mat(0xf4f8fa, { emissive: 0xdff4ff, emissiveIntensity: 0.8, roughness: 0.3 }),
    0, y, 0
  );
  disc.castShadow = false;
  g.add(disc);
  scene.add(g);

  const spot = new THREE.SpotLight(0xeaf6ff, 60, 8, 0.6, 0.5, 1.6);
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
  // arms reaching toward the handoff point (-z)
  for (const s of [-1, 1]) {
    const arm = mesh(new THREE.CapsuleGeometry(0.045, 0.4, 4, 10), scrubs, s * 0.2, 1.35, -0.16);
    arm.rotation.x = Math.PI / 2 - 0.35;
    g.add(arm);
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
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.008, 12, 40), ringMat);
  ring.rotation.x = Math.PI / 2;
  const discMat = new THREE.MeshBasicMaterial({
    color: COLORS.handoff,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.09, 32), discMat);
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
  scene.background = new THREE.Color(0xe6efee);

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
  scene.add(new THREE.HemisphereLight(0xf2fbff, 0xbfd3cf, 0.9));
  scene.add(new THREE.AmbientLight(0xffffff, 0.25));
  const fill = new THREE.DirectionalLight(0xe8f4ff, 0.5);
  fill.position.set(3, 4, 4);
  scene.add(fill);

  buildRoom(scene);
  buildTable(scene);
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

  return { scene, camera, renderer, controls, onFrame, handoffMarker, surgeonHead, setCameraFocus, dispose };
}
