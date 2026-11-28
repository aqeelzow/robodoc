// RoboDoc app shell (Person 5).
// Renders the header, instrument count, STOP / Reset all, banner, action log and
// text command box, and fans state out to the 3D OR (Person 3) and viewer (Person 4).
// The bridge server owns all state: this file never changes state locally, it only
// sends commands and renders what comes back over SSE.

import fixture from "../../shared/fixtures/state.json";
import { noteEstopRobot, startEstopListener } from "./estop.js";

// Person 3 and 4 modules are picked up automatically once they exist, so nobody
// has to edit this file (and no merge conflicts) when they land:
//   web/src/or/index.js      export function createOR(el, manifest) { return { update(state) {} } }
//   web/src/viewer/index.js  export function createViewer(el, manifest) { return { update(state) {} } }
const orModules = import.meta.glob("./or/index.js", { eager: true });
const viewerModules = import.meta.glob("./viewer/index.js", { eager: true });

const $ = (id) => document.getElementById(id);

const INSTRUMENT_LABELS = {
  scalpel: "scalpel", forceps: "forceps", scissors: "scissors",
  needle_driver: "needle driver", hemostat: "hemostat",
  retractor: "retractor", suction: "suction",
};

let manifest = { patients: [], studies: [] };
let views = [];
let lastLogId = null;
let gotLiveState = false;

// ---------- commands ----------

export async function sendCommand(type, args = {}) {
  try {
    const res = await fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, args, source: "manual" }),
    });
    return await res.json();
  } catch {
    return { ok: false, message: "The OR system isn't running." };
  }
}

async function sendText(text) {
  try {
    const res = await fetch("/api/text", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    return await res.json();
  } catch {
    return { ok: false, message: "The OR system isn't running." };
  }
}

// ---------- rendering ----------

function render(state) {
  renderHeader(state);
  renderCount(state.instruments || {});
  renderLog(state.log || []);
  for (const v of views) {
    try { v.update(state); } catch (err) { console.error("view update failed", err); }
  }
}

function renderHeader(state) {
  const p = state.patient;
  if (p) {
    $("patient").innerHTML = `<b>${p.name}</b>, ${p.age} · ${p.procedure}`;
  }
  const status = state.robot?.status || "idle";
  noteEstopRobot(status);
  const task = state.robot?.currentTask;
  const pill = $("robot-status");
  pill.className = `pill ${status}`;
  pill.textContent =
    status === "busy" && task
      ? `Robot: ${task.action === "hand" ? "handing" : "returning"} ${INSTRUMENT_LABELS[task.instrument] || task.instrument}`
      : status === "stopped" ? "Robot: STOPPED" : "Robot: idle";
}

function renderCount(instruments) {
  const names = Object.keys(instruments);
  const total = names.length;
  const onTray = names.filter((n) => instruments[n].location === "tray");
  const away = names.filter((n) => instruments[n].location !== "tray");
  const allIn = total > 0 && away.length === 0;

  const awayText = away
    .map((n) => {
      const where = instruments[n].location === "moving" ? "moving" : "with surgeon";
      return `${INSTRUMENT_LABELS[n] || n} ${where}`;
    })
    .join(", ");

  $("count").classList.toggle("all-in", allIn);
  $("count-summary").innerHTML = allIn
    ? `✓ All ${total} instruments accounted for`
    : `<span class="num">${onTray.length} of ${total}</span> on tray · ${awayText}`;

  $("count-chips").innerHTML = names
    .slice()
    .sort((a, b) => instruments[a].slot - instruments[b].slot)
    .map((n) => `<span class="chip ${instruments[n].location}">${INSTRUMENT_LABELS[n] || n}</span>`)
    .join("");
}

function sourceIcon(source) {
  if (source === "voice") return "🎙";
  if (source === "estop") return "🛑";
  if (source === "scene") return "🤖";
  return "⌨";
}

function describe(entry) {
  const a = entry.args || {};
  const label = {
    "robot.hand_instrument": `hand ${INSTRUMENT_LABELS[a.instrument] || a.instrument || ""}`,
    "robot.return_instrument": `return ${INSTRUMENT_LABELS[a.instrument] || a.instrument || ""}`,
    "robot.count_instruments": "count instruments",
    "robot.stop": "stop",
    "robot.reset": "reset robot",
    "system.reset_all": "reset all",
    "robot.complete": "handoff done",
  }[entry.type];
  return label || entry.type.replace(/^[a-z]+\./, "").replaceAll("_", " ");
}

function timeOf(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
}

function renderLog(log) {
  // Newest first, whatever order the server keeps.
  const entries = log.slice().sort((a, b) => b.ts - a.ts);
  const newest = entries[0];
  const isNew = newest && newest.id !== lastLogId;

  $("log").innerHTML = entries
    .map(
      (e, i) => `<li class="${e.ok ? "" : "bad"} ${isNew && i === 0 ? "new" : ""}">
        <span>${sourceIcon(e.source)}</span>
        <span>${timeOf(e.ts)}</span>
        <span class="msg">${escapeHtml(e.message || "")}</span>
      </li>`
    )
    .join("");

  if (newest) {
    $("banner-text").innerHTML =
      `<span class="said">${escapeHtml(describe(newest))}</span> → ` +
      `<span class="reply ${newest.ok ? "" : "bad"}">${escapeHtml(newest.message || "")}</span>`;
    $("banner").querySelector(".banner-icon").textContent = sourceIcon(newest.source);
    if (isNew && lastLogId !== null) {
      const b = $("banner");
      b.classList.remove("flash");
      void b.offsetWidth; // restart the animation
      b.classList.add("flash");
    }
  }
  lastLogId = newest ? newest.id : lastLogId;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function setConn(live) {
  const c = $("conn");
  c.className = `pill conn ${live ? "live" : "offline"}`;
  c.textContent = live ? "● Live" : "○ Offline (fixture)";
}

// ---------- wiring ----------

async function init() {
  try {
    manifest = await (await fetch("/studies/manifest.json")).json();
  } catch (err) {
    console.warn("Could not load studies manifest", err);
  }

  const createOR = Object.values(orModules)[0]?.createOR;
  const createViewer = Object.values(viewerModules)[0]?.createViewer;
  if (createOR) { $("or").innerHTML = ""; views.push(createOR($("or"), manifest)); }
  if (createViewer) { $("viewer").innerHTML = ""; views.push(createViewer($("viewer"), manifest)); }

  // Show the fixture right away so the page is never empty.
  render(fixture);
  setConn(false);

  const es = new EventSource("/api/events");
  es.addEventListener("state", (e) => {
    gotLiveState = true;
    setConn(true);
    render(JSON.parse(e.data));
  });
  es.onopen = () => setConn(true);
  es.onerror = () => setConn(false); // EventSource retries on its own
  // If the server is up but SSE is slow, pull the state once.
  fetch("/api/state")
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => { if (s && !gotLiveState) { setConn(true); render(s); } })
    .catch(() => {});

  // Hard STOP: button and Esc key. Never goes through voice.
  // Ctrl+Alt is VoiceOS's talk key. While the arm is moving, that key retracts
  // immediately. "Arm instant stop" also hears the word "stop" on this machine.
  startEstopListener();
  const hardStop = () => {
    window.dispatchEvent(new CustomEvent("robodoc-estop"));
    sendCommand("robot.stop");
  };
  $("btn-stop").addEventListener("click", hardStop);
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") hardStop(); });

  $("btn-reset").addEventListener("click", () => sendCommand("system.reset_all"));

  $("cmd").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("cmd-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    const reply = $("cmd-reply");
    reply.className = "cmd-reply";
    reply.textContent = "…";
    const res = await sendText(text);
    reply.className = `cmd-reply ${res.ok ? "" : "bad"}`;
    reply.textContent = res.message || (res.ok ? "Done." : "Didn't work.");
  });
}

init();
