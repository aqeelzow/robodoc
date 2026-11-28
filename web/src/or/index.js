import * as THREE from "three";
import { createStage } from "./scene.js";
import { createInstruments } from "./instruments.js";
import { createArm } from "./arm.js";
import { createOverlay } from "./overlay.js";
import { createMonitor } from "./monitor.js";
import { createARView } from "./arview.js";
import { createVitals } from "./vitals.js";
import { createScenarioRunner } from "./scenario.js";
import { createInteraction } from "./interact.js";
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

export function createOR(containerEl, manifest, options = {}) {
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
  let monitorRoots = [];
  try {
    const before = new Set(stage.scene.children);
    monitor = createMonitor(stage.scene, manifest);
    monitorRoots = stage.scene.children.filter((c) => !before.has(c)); // screen + boom, for interaction tags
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

  let interact = null;
  try {
    interact = createInteraction({ stage, instruments, arm, monitorRoots, containerEl });
    arView?.setInteraction?.(interact);
  } catch (e) {
    console.warn("[or] interaction init failed", e);
  }
  stage.onFrame((dt) => {
    try {
      interact?.tick(dt);
    } catch (e) {
      console.warn("[or] interaction tick failed", e);
    }
  });

  let vitals = null;
  try {
    vitals = createVitals(stage);
  } catch (e) {
    console.warn("[or] vitals init failed", e);
  }
  stage.onFrame((dt) => {
    try {
      vitals?.tick(dt);
    } catch (e) {
      console.warn("[or] vitals tick failed", e);
    }
  });
  // Scenario-owned instrument visuals: while a name is in visualOverride, reconcile()
  // and the task animations leave its mesh alone (e.g. the forceps retained in the patient).
  const visualOverride = new Map(); // name -> parent it's held under
  function reassertOverrides() {
    // instruments.place() re-lays out everything "with the surgeon"; put held meshes back
    for (const [n, parent] of visualOverride) {
      const m = instruments.meshes[n];
      if (m && m.parent !== parent) {
        parent.add(m);
        m.position.set(0, 0, 0);
        m.rotation.set(0, 0, 0);
        m.scale.set(1, 1, 1);
        glides.delete(n);
      }
    }
  }
  const sceneHooks = {
    holdInstrument(name, parent) {
      const m = instruments.meshes[name];
      if (!m || !parent) return false;
      visualOverride.set(name, parent);
      glides.delete(name);
      if (held === name) held = null;
      placed[name] = "override";
      parent.add(m);
      m.position.set(0, 0, 0);
      m.rotation.set(0, 0, 0);
      m.scale.set(1, 1, 1);
      return true;
    },
    releaseInstrument(name, opts = {}) {
      if (!visualOverride.has(name)) return;
      visualOverride.delete(name);
      placed[name] = "override";
      const s = lastState?.instruments?.[name];
      const location = s?.location === "surgeon" ? "surgeon" : "tray";
      placeNow(name, location, slotOf(lastState, name), { dur: opts.dur ?? 0.9, arc: opts.arc ?? 0.18 });
    },
    isHeld: (name) => visualOverride.has(name),
  };

  let scenarios = null;
  try {
    scenarios = createScenarioRunner({ stage, arView, vitals, containerEl, manifest, interact, instruments, hooks: sceneHooks });
  } catch (e) {
    console.warn("[or] scenario init failed", e);
  }
  if (options?.openScenarioMenu) scenarios?.openMenu?.();
  stage.onFrame((dt) => {
    try {
      scenarios?.tick(dt);
    } catch (e) {
      console.warn("[or] scenario tick failed", e);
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
  let heldRate = 14; // how fast a held instrument settles onto the fingertips (higher = snappier)
  const glides = new Map(); // name -> { from, fromQ, to, toQ, t, dur, arc }
  let lastState = null;

  let gen = 0; // bumps on every abort; running tasks bail when it changes
  let run = null; // { id, name }
  let lastTaskId = null;
  let firstUpdate = true;
  let needsHome = false;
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
      if (m) m.position.lerp(ZERO, 1 - Math.exp(-dt * heldRate)); // settle onto the fingertips
    }
    for (const [name, g] of glides) {
      const m = instruments.meshes[name];
      if (!m) {
        glides.delete(name);
        continue;
      }
      g.t = Math.min(1, g.t + dt / (g.dur || GLIDE_S));
      const k = ease(g.t);
      m.position.lerpVectors(g.from, g.to, k);
      if (g.arc) m.position.y += g.arc * Math.sin(Math.PI * k);
      m.quaternion.slerpQuaternions(g.fromQ, g.toQ, k);
      if (g.t >= 1) glides.delete(name);
    }
  });

  function placeNow(name, location, slot, opts) {
    const m = instruments.meshes[name];
    if (!m || visualOverride.has(name)) return;
    const from = new THREE.Vector3();
    const fromQ = new THREE.Quaternion();
    m.getWorldPosition(from);
    m.getWorldQuaternion(fromQ);
    glides.delete(name);
    instruments.place(name, location, slot); // reparents to the scene (or a surgeon hand anchor)
    if (visualOverride.size) reassertOverrides();
    if (held === name) held = null;
    placed[name] = locKey(location, slot);
    if (!m.parent) return;
    if (m.parent !== stage.scene) {
      // glide in the new parent's local frame so it ends exactly on the anchor
      const p = m.parent;
      p.updateWorldMatrix(true, false);
      p.worldToLocal(from);
      const pq = new THREE.Quaternion();
      p.getWorldQuaternion(pq);
      fromQ.premultiply(pq.invert());
    }
    const to = m.position.clone();
    const toQ = m.quaternion.clone();
    if (from.distanceToSquared(to) < 1e-6) return;
    m.position.copy(from);
    m.quaternion.copy(fromQ);
    glides.set(name, { from, fromQ, to, toQ, t: 0, dur: opts?.dur, arc: opts?.arc });
  }

  function grab(name, rate = 14) {
    const m = instruments.meshes[name];
    if (!m) return;
    glides.delete(name);
    arm.gripper.attach(m); // keeps the world transform; the frame loop eases it onto the fingertips
    held = name;
    heldRate = rate;
    placed[name] = "held";
  }

  function endTaskVisuals(...names) {
    for (const name of names) if (name) instruments.setHighlight(name, false);
    stage.handoffMarker?.setActive?.(false);
    focus("default");
  }

  function abort() {
    gen++;
    arm.freeze();
    if (run) endTaskVisuals(run.name, run.take);
    run = null;
  }

  // Put every instrument not in `skip` where state says it is (scenario-held ones excepted).
  function syncInstruments(state, skip) {
    const insts = state?.instruments || {};
    const wasHeld = held;
    INSTRUMENT_NAMES.forEach((name, i) => {
      if (skip?.has(name)) return;
      const s = insts[name];
      if (!s && name !== wasHeld) return;
      // "moving" with no animation of ours (page loaded mid-task) stays in its tray slot
      const location = s?.location === "surgeon" ? "surgeon" : "tray";
      const slot = Number.isInteger(s?.slot) ? s.slot : i;
      if (visualOverride.has(name)) return;
      if (placed[name] !== locKey(location, slot)) placeNow(name, location, slot);
    });
    if (held && !skip?.has(held)) placeNow(held, "tray", slotOf(state, held)); // held something not in state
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

    const k = scenarios?.armTimeScale?.() ?? 1; // scenario mode can slow the arm down
    if (visualOverride.has(name)) {
      // the scenario owns this mesh (e.g. it's inside the patient): don't animate it
      postComplete(task.id);
      return;
    }
    const take = task.action === "swap" ? task.take : null;
    run = { id: task.id, name, take };
    needsHome = false;
    try {
      if (!instruments.meshes[name]) throw new Error(`unknown instrument ${name}`);
      if (take && !instruments.meshes[take]) throw new Error(`unknown instrument ${take}`);
      // a task cut short by the server (timeout, queue) may have left things mid-move: match state first
      syncInstruments(state, new Set([name, take]));
      instruments.setHighlight(name, true);
      if (take) instruments.setHighlight(take, true);
      stage.handoffMarker?.setActive?.(true);
      focus("tray");
      arm.setGrip(false, 150 * k); // fire and forget; its promise swallows cancellation

      if (task.action === "hand" || task.action === "swap") {
        if (placed[name] !== locKey("tray", slot)) placeNow(name, "tray", slot);
        const takeOwned = take && visualOverride.has(take); // e.g. the retained forceps: the scenario keeps it
        if (take && !takeOwned && placed[take] !== "surgeon") placeNow(take, "surgeon", slotOf(state, take));
        await arm.tweenTo(above, 650 * k);
        check();
        await arm.tweenTo(gripPose, 350 * k);
        check();
        await arm.setGrip(true, 180 * k);
        check();
        grab(name);
        await wait(150 * k);
        check();
        await arm.tweenTo(above, 330 * k);
        check();
        await arm.tweenTo("handoff", 800 * k);
        check();
        await arm.setGrip(false, 180 * k);
        check();
        if (!take || takeOwned) {
          placeNow(name, "surgeon", slot);
        } else {
          // swap: the new instrument becomes the right-hand one, and the old one comes up into the open gripper
          const tm = instruments.meshes[take];
          const tp = new THREE.Vector3();
          const tq = new THREE.Quaternion();
          tm.getWorldPosition(tp);
          tm.getWorldQuaternion(tq);
          placeNow(name, "surgeon", slot); // re-lays out the hands; undo the jump for the outgoing one
          if (tm.parent === stage.scene) {
            tm.position.copy(tp);
            tm.quaternion.copy(tq);
          }
          grab(take, 6); // slow settle: it visibly glides from the hand to the fingertips
          await wait(250 * k);
          check();
          await arm.setGrip(true, 180 * k);
          check();
          await wait(120 * k);
          check();
          const takeSlot = slotOf(state, take);
          await arm.tweenTo(`above_slot_${takeSlot}`, 700 * k);
          check();
          await arm.tweenTo(`grip_slot_${takeSlot}`, 330 * k);
          check();
          await arm.setGrip(false, 160 * k);
          check();
          placeNow(take, "tray", takeSlot);
          await arm.tweenTo("home", 600 * k);
          check();
        }
      } else {
        if (placed[name] !== "surgeon" && held !== name) placeNow(name, "surgeon", slot);
        await arm.tweenTo("handoff", 750 * k);
        check();
        await arm.setGrip(true, 180 * k);
        check();
        grab(name);
        await wait(120 * k);
        check();
        await arm.tweenTo(above, 750 * k);
        check();
        await arm.tweenTo(gripPose, 330 * k);
        check();
        await arm.setGrip(false, 160 * k);
        check();
        placeNow(name, "tray", slot);
        await arm.tweenTo("home", 600 * k);
        check();
      }

      endTaskVisuals(name, take);
      run = null;
      if (task.action === "hand" || (take && visualOverride.has(take))) arm.tweenTo("home", 700 * k); // tidy up; next task cancels it if needed
      postComplete(task.id);
    } catch (e) {
      if (e?.cancelled) return; // stop/reset/new state took over
      console.warn("[or] task failed", e);
      if (gen === myGen) {
        endTaskVisuals(name, take);
        run = null;
        postComplete(task.id); // don't leave the server waiting on a broken animation
      }
    }
  }

  // Make the scene match state when no animation owns it.
  function reconcile(state, status, task) {
    syncInstruments(state, null);
    if (needsHome && !task && status === "idle") {
      needsHome = false;
      arm.setGrip(false, 250);
      arm.tweenTo("home", 900);
    }
  }

  function update(state) {
    if (state) lastState = state;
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
      scenarios?.update(state);
    } catch (e) {
      console.warn("[or] scenario update failed", e);
    }
    try {
      if (!state || !state.robot) return;
      lastState = state;
      const robot = state.robot;
      const status = robot.status || "idle";
      const task = robot.currentTask || null;
      arm.setStatus(status);

      if (status === "stopped") {
        // Retract right away (Person 2's estop behaviour): drop what the gripper holds back on its slot, arm home.
        if (task) cancelledTaskId = task.id;
        retractToTray(state);
        // anything else out of place (e.g. a swap stopped after the handoff) goes back to where the server says
        syncInstruments(state, null);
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
        if (fresh && (task.action === "hand" || task.action === "return" || task.action === "swap")) {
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

  try {
    containerEl.__or = { stage, arView, interact, scenarios, instruments }; // console/debug handle
  } catch {
    /* ignore */
  }
  return { update, interact, scenarios };
}
