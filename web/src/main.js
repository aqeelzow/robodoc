// RoboDoc Simulator shell: a full-screen 3D OR with floating controls.
// The bridge server owns all state: this file only sends commands and renders
// what comes back over SSE.

import fixture from "../../shared/fixtures/state.json";
import { createOR } from "./or/index.js";

const $ = (id) => document.getElementById(id);

const INSTRUMENT_LABELS = {
  scalpel: "scalpel", forceps: "forceps", scissors: "scissors",
  needle_driver: "needle driver", hemostat: "hemostat",
  retractor: "retractor", suction: "suction",
};

let manifest = { patients: [], studies: [] };
let orView = null;
let lastLogId = null;
let gotLiveState = false;

async function post(url, body) {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch {
    return { ok: false, message: "The OR system isn't running." };
  }
}

const sendCommand = (type, args = {}) => post("/api/command", { type, args, source: "manual" });
const sendText = (text) => post("/api/text", { text });

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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

const sourceIcon = (s) => (s === "voice" ? "🎙" : s === "scene" ? "🤖" : "⌨");
const sourceName = (s) => (s === "voice" ? "voice" : s === "scene" ? "scene" : "manual");

function showReply(source, text, ok) {
  const r = $("reply");
  r.classList.toggle("bad", !ok);
  $("reply-icon").textContent = sourceIcon(source);
  $("reply-text").innerHTML = `<span class="src">${sourceName(source)}</span> · ${escapeHtml(text)}`;
  r.classList.remove("flash");
  void r.offsetWidth;
  r.classList.add("flash");
}

function render(state) {
  const status = state.robot?.status || "idle";
  const task = state.robot?.currentTask;
  const pill = $("robot-status");
  pill.className = `pill ${status}`;
  pill.textContent =
    status === "busy" && task
      ? `Robot: ${task.action === "hand" ? "handing" : "returning"} ${INSTRUMENT_LABELS[task.instrument] || task.instrument}`
      : status === "stopped" ? "Robot: STOPPED" : "Robot: idle";

  // Resume only makes sense while the arm is stopped; say what it will pick back up.
  const resume = $("btn-resume");
  resume.hidden = status !== "stopped";
  const interrupted = state.robot?.stoppedTask;
  resume.textContent = interrupted
    ? `RESUME ▶ ${interrupted.action === "hand" ? "hand" : "return"} ${INSTRUMENT_LABELS[interrupted.instrument] || interrupted.instrument}`
    : "RESUME";

  const log = state.log || [];
  const newest = log.slice().sort((a, b) => b.ts - a.ts)[0];
  if (newest && newest.id !== lastLogId) {
    if (lastLogId !== null || gotLiveState) {
      showReply(newest.source, `${describe(newest)}: ${newest.message || ""}`.replace(/: $/, ""), newest.ok);
    }
    lastLogId = newest.id;
  }

  try { orView?.update(state); } catch (err) { console.error("view update failed", err); }
}

function setConn(live) {
  const c = $("conn");
  c.className = `pill conn ${live ? "live" : "offline"}`;
  c.textContent = live ? "● Live" : "○ Offline";
}

async function init() {
  try {
    manifest = await (await fetch("/studies/manifest.json")).json();
  } catch (err) {
    console.warn("Could not load studies manifest", err);
  }

  orView = createOR($("or"), manifest, { openScenarioMenu: true });

  render(fixture);
  setConn(false);

  const es = new EventSource("/api/events");
  es.addEventListener("state", (e) => {
    gotLiveState = true;
    setConn(true);
    render(JSON.parse(e.data));
  });
  es.onopen = () => setConn(true);
  es.onerror = () => setConn(false);
  fetch("/api/state")
    .then((r) => (r.ok ? r.json() : null))
    .then((s) => { if (s && !gotLiveState) { setConn(true); render(s); } })
    .catch(() => {});

  $("btn-stop").addEventListener("click", () => sendCommand("robot.stop"));
  $("btn-resume").addEventListener("click", () => sendCommand("robot.resume"));
  window.addEventListener("keydown", (e) => { if (e.key === "Escape") sendCommand("robot.stop"); });

  $("cmd").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("cmd-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    const res = await sendText(text);
    showReply("manual", res.message || (res.ok ? "Done." : "Didn't work."), !!res.ok);
  });
}

init();
