import * as THREE from "three";
import { createStage } from "./scene.js";
import { createInstruments } from "./instruments.js";
import { createArm } from "./arm.js";
import { createOverlay } from "./overlay.js";
import { createMonitor } from "./monitor.js";
import { createARView } from "./arview.js";
import procedure from "../../../shared/procedure.json";
import { INSTRUMENT_NAMES } from "./constants.js";

// A task whose startedAt is older than this on the first state we ever see was
// already underway before the page loaded: don't replay it.
const FRESH_TASK_MS = 1500;
const GLIDE_S = 0.35; // instruments slide into their resting spot instead of popping

const ZERO = new THREE.Vector3();

function ease(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function locKey(location, slot) {
  return location === "surgeon" ? "surgeon" : `tray:${slot}`;
}

function slotOf(state, name) {
  const s = state?.instruments?.[name]?.slot;
  return Number.isInteger(s) ? s : Math.max(0, INSTRUMENT_NAMES.indexOf(name));
}

function postComplete(taskId) {
  try {
    Promise.resolve(
      fetch("/api/robot/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskId }),
      })
    )
      .then((r) => {
        if (r && !r.ok) console.warn(`[or] /api/robot/complete ${taskId} -> ${r.status}`);
      })
      .catch((e) => console.warn("[or] /api/robot/complete failed", e));
  } catch (e) {
    console.warn("[or] /api/robot/complete failed", e);
  }
}

export function createOR(containerEl, manifest) {
  const stage = createStage(containerEl);
  const instruments = createInstruments(stage.scene);
  const arm = createArm(stage.scene);
  let overlay = null;
  try {
    overlay = createOverlay(stage.scene, manifest);
  } catch (e) {
    console.warn("[or] overlay init failed", e);
  }
  let monitor = null;
  try {
    monitor = createMonitor(stage.scene, manifest);
  } catch (e) {
    console.warn("[or] monitor init failed", e);
  }
  stage.onFrame((dt) => {
    try {
      monitor?.tick(dt);
    } catch (e) {
      console.warn("[or] monitor tick failed", e);
    }
  });
  stage.onFrame((dt) => {
    try {
      overlay?.tick(dt);
    } catch (e) {
      console.warn("[or] overlay tick failed", e);
    }
  });
  let arView = null;
  try {
    arView = createARView(stage, instruments, manifest, procedure);
  } catch (e) {
    console.warn("[or] ar view init failed", e);
  }
  stage.onFrame((dt) => {
    try {
      arView?.tick(dt);
    } catch (e) {
      console.warn("[or] ar view tick failed", e);
    }
  });

  function focus(mode) {
    try {
      stage.setCameraFocus?.(mode);
    } catch (e) {
      console.warn("[or] setCameraFocus failed", e);
    }
  }

  // What the scene currently shows, so update() only moves things that changed.
  const placed = {};
  INSTRUMENT_NAMES.forEach((n, i) => (placed[n] = locKey("tray", i))); // instruments.js starts them in the tray
  let held = null; // name of the instrument attached to the gripper
  const glides = new Map(); // name -> { from, fromQ, to, toQ, t }

  let gen = 0; // bumps on every abort; running tasks bail when it changes
  let run = null; // { id, name }
  let lastTaskId = null;
  let firstUpdate = true;
  let needsHome = false;
  let lastState = null;
  let retracting = false;
  let cancelledTaskId = null;

  // Stop must not finish the handoff. Drop anything in the gripper back on its
  // tray slot and send the arm home, instead of freezing it over the surgeon.
  function retractToTray(state) {
    if (retracting) return;
    retracting = true;
    const name = run?.name || held;
    if (run?.id) cancelledTaskId = run.id;
    const slot = name ? slotOf(state, name) : 0;
    gen += 1;
    arm.freeze();
    if (run) endTaskVisuals(run.name);
    run = null;
    if (name && held === name) placeNow(name, "tray", slot);
    arm.setGrip(false, 90);
    arm.tweenTo("home", 380);
    arm.setStatus("stopped");
    focus("default");
    needsHome = false;
  }

  window.addEventListener("robodoc-estop", () => {
    try {
      retractToTray(lastState);
    } catch (e) {
      console.warn("[or] estop retract failed", e);
    }
  });

  stage.onFrame((dt) => {
    arm.update(dt);
    if (held) {
      const m = instruments.meshes[held];
      if (m) m.position.lerp(ZERO, 1 - Math.exp(-dt * 14)); // settle onto the fingertips
    }
    for (const [name, g] of glides) {
      const m = instruments.meshes[name];
      if (!m) {
        glides.delete(name);
        continue;
      }
      g.t = Math.min(1, g.t + dt / GLIDE_S);
      const k = ease(g.t);
      m.position.lerpVectors(g.from, g.to, k);
      m.quaternion.slerpQuaternions(g.fromQ, g.toQ, k);
      if (g.t >= 1) glides.delete(name);
    }
  });

  function placeNow(name, location, slot) {
    const m = instruments.meshes[name];
    if (!m) return;
    const from = new THREE.Vector3();
    const fromQ = new THREE.Quaternion();
    m.getWorldPosition(from);
    m.getWorldQuaternion(fromQ);
    glides.delete(name);
    instruments.place(name, location, slot); // reparents to the scene
    if (held === name) held = null;
    placed[name] = locKey(location, slot);
    if (m.parent !== stage.scene) return;
    const to = m.position.clone();
    const toQ = m.quaternion.clone();
    if (from.distanceToSquared(to) < 1e-6) return;
    m.position.copy(from);
    m.quaternion.copy(fromQ);
    glides.set(name, { from, fromQ, to, toQ, t: 0 });
  }

  function grab(name) {
    const m = instruments.meshes[name];
    if (!m) return;
    glides.delete(name);
    arm.gripper.attach(m); // keeps the world transform; the frame loop eases it onto the fingertips
    held = name;
    placed[name] = "held";
  }

  function endTaskVisuals(name) {
    if (name) instruments.setHighlight(name, false);
    stage.handoffMarker?.setActive?.(false);
    focus("default");
  }

  function abort() {
    gen++;
    arm.freeze();
    if (run) endTaskVisuals(run.name);
    run = null;
  }

  async function runTask(task, state) {
    const myGen = ++gen;
    const name = task.instrument;
    const slot = slotOf(state, name);
    const above = `above_slot_${slot}`;
    const gripPose = `grip_slot_${slot}`;
    const check = () => {
      if (gen !== myGen) {
        const e = new Error("task aborted");
        e.cancelled = true;
        throw e;
      }
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    run = { id: task.id, name };
    needsHome = false;
    try {
      if (!instruments.meshes[name]) throw new Error(`unknown instrument ${name}`);
      instruments.setHighlight(name, true);
      stage.handoffMarker?.setActive?.(true);
      focus("tray");
      arm.setGrip(false, 150); // fire and forget; its promise swallows cancellation

      if (task.action === "hand") {
        if (held && held !== name) placeNow(held, "tray", slotOf(state, held));
        if (placed[name] !== locKey("tray", slot)) placeNow(name, "tray", slot);
        await arm.tweenTo(above, 650);
        check();
        await arm.tweenTo(gripPose, 350);
        check();
        await arm.setGrip(true, 180);
        check();
        grab(name);
        await wait(150);
        check();
        await arm.tweenTo(above, 330);
        check();
        await arm.tweenTo("handoff", 800);
        check();
        await arm.setGrip(false, 180);
        check();
        placeNow(name, "surgeon", slot);
      } else {
        if (held && held !== name) placeNow(held, "tray", slotOf(state, held));
        if (placed[name] !== "surgeon" && held !== name) placeNow(name, "surgeon", slot);
        await arm.tweenTo("handoff", 750);
        check();
        await arm.setGrip(true, 180);
        check();
        grab(name);
        await wait(120);
        check();
        await arm.tweenTo(above, 750);
        check();
        await arm.tweenTo(gripPose, 330);
        check();
        await arm.setGrip(false, 160);
        check();
        placeNow(name, "tray", slot);
        await arm.tweenTo("home", 600);
        check();
      }

      endTaskVisuals(name);
      run = null;
      if (task.action === "hand") arm.tweenTo("home", 700); // tidy up; next task cancels it if needed
      postComplete(task.id);
    } catch (e) {
      if (e?.cancelled) return; // stop/reset/new state took over
      console.warn("[or] task failed", e);
      if (gen === myGen) {
        endTaskVisuals(name);
        run = null;
        postComplete(task.id); // don't leave the server waiting on a broken animation
      }
    }
  }

  // Make the scene match state when no animation owns it.
  function reconcile(state, status, task) {
    const insts = state.instruments || {};
    const wasHeld = held;
    INSTRUMENT_NAMES.forEach((name, i) => {
      const s = insts[name];
      if (!s && name !== wasHeld) return;
      // "moving" with no animation of ours (page loaded mid-task) stays in its tray slot
      const location = s?.location === "surgeon" ? "surgeon" : "tray";
      const slot = Number.isInteger(s?.slot) ? s.slot : i;
      if (placed[name] !== locKey(location, slot)) placeNow(name, location, slot);
    });
    if (held) placeNow(held, "tray", slotOf(state, held)); // held something not in state
    if (needsHome && !task && status === "idle") {
      needsHome = false;
      arm.setGrip(false, 250);
      arm.tweenTo("home", 900);
    }
  }

  function update(state) {
    try {
      monitor?.update(state);
    } catch (e) {
      console.warn("[or] monitor update failed", e);
    }
    try {
      overlay?.update(state); // independent of the robot: runs for every state, stopped/busy included
    } catch (e) {
      console.warn("[or] overlay update failed", e);
    }
    try {
      arView?.update(state);
    } catch (e) {
      console.warn("[or] ar view update failed", e);
    }
    try {
      if (!state || !state.robot) return;
      lastState = state;
      const robot = state.robot;
      const status = robot.status || "idle";
      const task = robot.currentTask || null;
      arm.setStatus(status);

      if (status === "stopped") {
        if (task) cancelledTaskId = task.id;
        retractToTray(state);
        focus("default");
        if (task) lastTaskId = task.id; // never resume a task after a stop
        firstUpdate = false;
        return;
      }

      retracting = false;
      if (task && task.id === cancelledTaskId) {
        arm.setStatus("stopped");
        firstUpdate = false;
        return;
      }

      if (run && (!task || task.id !== run.id)) {
        abort(); // server moved on (reset, auto-complete, new task)
        needsHome = true;
      }

      if (task && task.id !== lastTaskId) {
        lastTaskId = task.id;
        const fresh =
          !firstUpdate || !Number.isFinite(task.startedAt) || Date.now() - task.startedAt < FRESH_TASK_MS;
        firstUpdate = false;
        if (fresh && (task.action === "hand" || task.action === "return")) {
          runTask(task, state);
          return;
        }
      }
      firstUpdate = false;

      if (!run) reconcile(state, status, task);
    } catch (e) {
      console.warn("[or] update failed", e);
    }
  }

  return { update };
}
