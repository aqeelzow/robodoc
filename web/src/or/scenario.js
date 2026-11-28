import { SCENARIOS, STABLE, FLATLINE, LOOK_S, getScenario, maxLogId } from "./scenarios.js";
import * as THREE from "three";
import procedure from "../../../shared/procedure.json";
import {
  makeCanvasPlane,
  drawFrame,
  roundRect,
  setFont,
  wrap,
  CYAN,
  CYAN_DIM,
  WHITE,
  AMBER,
} from "./arview.js";

// Scenario mode: the engine watches server state through update(), never fakes the
// player's actions, and only POSTs setup commands at the start. HUD panels live in the
// AR glasses (arView.hud): scenario panel in the left column (arview's steps panel is
// hidden), vitals under the scan panel (diagram hidden), a center card for the
// brief/countdown/result and a center alert for urgent countdowns.

const BRIEF_S = 6; // brief on screen before GO; the last 3s count down
const GO_FLASH_S = 0.7;
const IDLE_HINT_S = 8;
const KIND_ICON = { look: "👁", act: "🖱", say: "🎙" };
const SETUP_IDLE_TIMEOUT_MS = 9000;
const GREEN = "#3ecf7a";
const RED = "#ff4d4f";
const OFFLINE_MSG = "Start the bridge server to run scenarios";

const STEPS = Array.isArray(procedure?.steps) ? procedure.steps : [];

class ServerDown extends Error {}

async function post(type, args = {}) {
  let res;
  try {
    res = await fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, args, source: "manual" }),
    });
  } catch {
    throw new ServerDown(OFFLINE_MSG);
  }
  if (!res.ok) throw new ServerDown(OFFLINE_MSG); // vite proxy answers 5xx when the bridge is down
  try {
    return await res.json();
  } catch {
    throw new ServerDown(OFFLINE_MSG);
  }
}

async function getState() {
  try {
    const res = await fetch("/api/state");
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } catch {
    throw new ServerDown(OFFLINE_MSG);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fmtClock(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function resolveText(v, ctx) {
  try {
    return typeof v === "function" ? v(ctx) : String(v || "");
  } catch {
    return "";
  }
}

// ------------------------------------------------------------------ DOM helpers
const UI = {
  bg: "rgba(4,30,40,0.84)",
  edge: "1px solid rgba(94,230,255,0.45)",
  font: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
};

function el(tag, style, text) {
  const e = document.createElement(tag);
  if (style) Object.assign(e.style, style);
  if (text != null) e.textContent = text;
  return e;
}

function button(text, primary) {
  const b = el("button", {
    font: `600 12px ${UI.font}`,
    color: primary ? "#04202a" : WHITE,
    background: primary ? CYAN : UI.bg,
    border: primary ? `1px solid ${CYAN}` : UI.edge,
    borderRadius: "7px",
    padding: "6px 12px",
    cursor: "pointer",
    whiteSpace: "nowrap",
    backdropFilter: "blur(4px)",
  }, text);
  b.type = "button";
  return b;
}

export function createScenarioRunner({ stage, arView, vitals, containerEl, manifest, interact, instruments, hooks } = {}) {
  const world = {
    get patient() {
      return stage?.patient || null;
    },
    interact: interact || null,
    instruments: instruments || null,
    hooks: hooks || null,
  };
  const studies = new Map();
  for (const s of Array.isArray(manifest?.studies) ? manifest.studies : []) {
    if (s && s.id != null) studies.set(String(s.id), s);
  }
  const isCT = (id) => {
    const s = studies.get(String(id));
    return s ? String(s.modality || "").toUpperCase() === "CT" : String(id) === "s1";
  };

  // ---------------------------------------------------------------- run state
  // phase: idle | setup | brief | running | won | failed
  let phase = "idle";
  let sc = null;
  let ctx = null;
  let token = 0;
  let t = 0; // seconds since GO
  let briefT = 0;
  let briefReady = false; // the brief waits for the Ready button before counting down
  let goFlash = 0;
  let idleT = 0;
  let hintId = null;
  let endReason = "";
  let endTime = 0;
  let lastState = null;
  let seenLogMax = 0;

  function safeVitals(fn) {
    try {
      if (vitals) fn(vitals);
    } catch (e) {
      console.warn("[or] scenario vitals failed", e);
    }
  }

  // ---------------------------------------------------------------- DOM launcher
  const root = el("div", {
    position: "absolute",
    top: "10px",
    right: "10px",
    zIndex: "20",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "6px",
    font: `500 12px ${UI.font}`,
    color: WHITE,
    pointerEvents: "none",
  });
  const toggle = button("Scenarios");
  toggle.style.pointerEvents = "auto";
  const menu = el("div", {
    display: "none",
    width: "270px",
    maxWidth: "calc(100vw - 40px)",
    background: UI.bg,
    border: UI.edge,
    borderRadius: "10px",
    padding: "10px",
    boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
    backdropFilter: "blur(6px)",
    pointerEvents: "auto",
  });
  const menuHead = el("div", { font: `700 11px ${UI.font}`, letterSpacing: "1.5px", color: CYAN, marginBottom: "8px" }, "SCENARIO MODE");
  menu.appendChild(menuHead);
  for (const s of SCENARIOS) {
    const row = el("div", {
      display: "flex",
      alignItems: "center",
      gap: "8px",
      padding: "7px 0",
      borderTop: "1px solid rgba(94,230,255,0.15)",
    });
    const txt = el("div", { flex: "1", minWidth: "0" });
    txt.appendChild(el("div", { font: `700 12.5px ${UI.font}`, color: WHITE }, s.title));
    txt.appendChild(el("div", { font: `400 11px ${UI.font}`, color: "rgba(225,245,250,0.7)", marginTop: "2px", lineHeight: "1.3" }, s.blurb));
    const go = button("Start", true);
    go.addEventListener("click", () => start(s.id));
    row.append(txt, go);
    menu.appendChild(row);
  }
  const msg = el("div", { display: "none", marginTop: "8px", color: AMBER, font: `600 11.5px ${UI.font}` });
  menu.appendChild(msg);
  root.append(toggle, menu);

  const endBar = el("div", {
    position: "absolute",
    left: "50%",
    bottom: "9%",
    transform: "translateX(-50%)",
    zIndex: "20",
    display: "none",
    gap: "10px",
  });
  const retry = button("Try again", true);
  const back = button("Back to room");
  retry.style.font = back.style.font = `700 13px ${UI.font}`;
  retry.style.padding = back.style.padding = "8px 16px";
  endBar.append(retry, back);

  const readyBar = el("div", {
    position: "absolute",
    left: "50%",
    bottom: "9%",
    transform: "translateX(-50%)",
    zIndex: "20",
    display: "none",
  });
  const readyBtn = button("I'm ready", true);
  readyBtn.style.font = `800 15px ${UI.font}`;
  readyBtn.style.padding = "10px 28px";
  readyBar.append(readyBtn);
  readyBtn.addEventListener("click", () => {
    if (phase !== "brief" || briefReady) return;
    briefReady = true;
    briefT = BRIEF_S - 3; // straight into the 3-2-1
    syncDom();
  });

  try {
    containerEl?.appendChild(root);
    containerEl?.appendChild(endBar);
    containerEl?.appendChild(readyBar);
  } catch (e) {
    console.warn("[or] scenario launcher mount failed", e);
  }

  let menuOpen = false;
  function showMessage(text) {
    msg.textContent = text || "";
    msg.style.display = text ? "block" : "none";
  }
  function syncDom() {
    const active = phase !== "idle";
    toggle.textContent = active ? "Quit scenario" : menuOpen ? "Close" : "Scenarios";
    menu.style.display = !active && menuOpen ? "block" : "none";
    endBar.style.display = phase === "won" || phase === "failed" ? "flex" : "none";
    readyBar.style.display = phase === "brief" && !briefReady ? "flex" : "none";
    try {
      if (containerEl) containerEl.dataset.scenario = phase === "idle" ? "" : `${sc?.id || ""}:${phase}${endReason ? ":" + endReason : ""}`;
    } catch {
      /* ignore */
    }
  }
  toggle.addEventListener("click", () => {
    if (phase !== "idle") {
      stop();
      return;
    }
    menuOpen = !menuOpen;
    if (menuOpen) showMessage("");
    syncDom();
  });
  retry.addEventListener("click", () => {
    if (sc) start(sc.id);
  });
  back.addEventListener("click", () => stop());

  // ---------------------------------------------------------------- HUD planes
  const PANEL_H = 940;
  const panelP = makeCanvasPlane(512, PANEL_H, 1011);
  const cardP = makeCanvasPlane(768, 520, 1013);
  const alertP = makeCanvasPlane(640, 190, 1014);
  let vitalsTex = null;
  let vitalsMesh = null;
  if (vitals?.canvas) {
    vitalsTex = new THREE.CanvasTexture(vitals.canvas);
    vitalsTex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: vitalsTex, transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false });
    vitalsMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    vitalsMesh.renderOrder = 1011;
    vitalsMesh.frustumCulled = false;
    vitalsMesh.visible = false;
  }
  const planes = [panelP.mesh, cardP.mesh, alertP.mesh];
  if (vitalsMesh) planes.push(vitalsMesh);
  try {
    arView?.hud?.add(...planes);
  } catch (e) {
    console.warn("[or] scenario hud mount failed", e);
  }

  let layoutKey = "";
  function layoutHud(L) {
    if (L.key === layoutKey) return;
    layoutKey = L.key;
    const { halfW, halfH, m, d } = L;
    const z = -d;
    // left column: scenario panel
    let wP = Math.min(0.66 * halfH, 0.5 * halfW);
    let hP = wP / panelP.aspect;
    if (hP > 2 * halfH - 2 * m) {
      hP = 2 * halfH - 2 * m;
      wP = hP * panelP.aspect;
    }
    panelP.mesh.scale.set(wP, hP, 1);
    panelP.mesh.position.set(-halfW + m + wP / 2, halfH - m - hP / 2, z);
    const leftEdge = -halfW + m + wP;
    // right column: vitals below the scan panel (diagram slot)
    let rightEdge = halfW - m - L.scan.w;
    if (vitalsMesh) {
      const wV = Math.max(L.diagram.w, Math.min(0.64 * halfH, 0.46 * halfW));
      const hV = wV / 2;
      vitalsMesh.scale.set(wV, hV, 1);
      vitalsMesh.position.set(halfW - m - wV / 2, L.scan.cy - L.scan.h / 2 - L.gap - hV / 2, z);
      rightEdge = Math.min(rightEdge, halfW - m - wV);
    }
    // center column: card + alert
    const cx = (leftEdge + rightEdge) / 2;
    const span = Math.max(0.4 * halfH, rightEdge - leftEdge - 2 * m);
    const wC = Math.min(1.2 * halfH, span);
    cardP.mesh.scale.set(wC, wC / cardP.aspect, 1);
    cardP.mesh.position.set(cx, 0.02 * halfH, z);
    const wA = Math.min(1.0 * halfH, span);
    alertP.mesh.scale.set(wA, wA / alertP.aspect, 1);
    alertP.mesh.position.set(cx, 0.16 * halfH, z);
  }

  // ---- scenario panel
  let panelKey = "";
  function drawPanel() {
    const c = panelP.ctx;
    const W = 512;
    const H = PANEL_H;
    const pad = 28;
    const tw = W - pad * 2;
    const limit = sc.timeLimitSec;
    const remaining = phase === "running" ? limit - t : phase === "won" || phase === "failed" ? limit - endTime : limit;
    drawFrame(c, W, H);
    c.textBaseline = "top";
    c.textAlign = "left";
    let y = pad + 4;
    setFont(c, 700, 22);
    c.fillStyle = CYAN;
    c.fillText("SCENARIO", pad, y);
    setFont(c, 600, 18);
    c.fillStyle = CYAN_DIM;
    c.textAlign = "right";
    c.fillText(`STEP ${sc.step + 1}/${STEPS.length || 7}`, W - pad, y + 3);
    c.textAlign = "left";
    y += 34;
    setFont(c, 700, 34);
    c.fillStyle = WHITE;
    for (const l of wrap(c, sc.title, tw).slice(0, 2)) {
      c.fillText(l, pad, y);
      y += 40;
    }
    setFont(c, 500, 21);
    c.fillStyle = "rgba(225,245,250,0.6)";
    c.fillText(STEPS[sc.step]?.title || "", pad, y + 2);
    y += 36;

    // timer
    const frac = Math.max(0, Math.min(1, remaining / limit));
    const timeCol = phase === "won" ? GREEN : phase === "failed" ? RED : remaining <= 8 ? RED : remaining <= 15 ? AMBER : WHITE;
    setFont(c, 800, 62);
    c.fillStyle = timeCol;
    c.fillText(fmtClock(remaining), pad, y);
    setFont(c, 600, 18);
    c.fillStyle = CYAN_DIM;
    c.textAlign = "right";
    c.fillText(phase === "won" ? "SOLVED" : phase === "failed" ? "ENDED" : "REMAINING", W - pad, y + 38);
    c.textAlign = "left";
    y += 72;
    c.fillStyle = "rgba(94,230,255,0.18)";
    c.fillRect(pad, y, tw, 8);
    c.fillStyle = timeCol;
    c.fillRect(pad, y, tw * frac, 8);
    y += 26;

    // objectives
    const req = sc.objectives.filter((o) => !o.bonus);
    const nDone = req.filter((o) => ctx.done[o.id]).length;
    setFont(c, 700, 18);
    c.fillStyle = CYAN_DIM;
    c.fillText("OBJECTIVES", pad, y);
    c.textAlign = "right";
    c.fillText(`${nDone}/${req.length}`, W - pad, y);
    c.textAlign = "left";
    setFont(c, 600, 15);
    c.fillStyle = "rgba(225,245,250,0.5)";
    c.fillText("👁 look   🖱 click   🎙 say", pad + 120, y + 2);
    y += 32;
    for (const o of sc.objectives) {
      const done = !!ctx.done[o.id];
      const bx = pad;
      const s = 26;
      const active = !done && o.id === activeId();
      roundRect(c, bx, y + 1, s, s, 5);
      if (done) {
        c.fillStyle = GREEN;
        c.fill();
        c.strokeStyle = "#04202a";
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(bx + 6, y + 14);
        c.lineTo(bx + 11, y + 20);
        c.lineTo(bx + 21, y + 7);
        c.stroke();
      } else {
        c.strokeStyle = o.bonus ? AMBER : CYAN;
        c.lineWidth = 2.5;
        c.stroke();
      }
      if (active) {
        c.fillStyle = "rgba(94,230,255,0.14)";
        c.fillRect(pad - 8, y - 5, tw + 16, 36);
        c.fillStyle = CYAN;
        c.fillRect(pad - 8, y - 5, 4, 36);
      }
      setFont(c, 400, 24);
      c.globalAlpha = done ? 0.55 : 1;
      c.fillText(KIND_ICON[o.kind || "say"] || "", bx + 36, y + 1);
      c.globalAlpha = 1;
      setFont(c, done ? 500 : 600, 24);
      c.fillStyle = done ? "rgba(160,235,190,0.8)" : WHITE;
      const lines = wrap(c, o.label, tw - 78).slice(0, 2);
      let ly = y;
      for (const l of lines) {
        c.fillText(l, bx + 72, ly);
        ly += 29;
      }
      if (o.bonus) {
        setFont(c, 700, 14);
        c.fillStyle = AMBER;
        c.fillText("BONUS", bx + 72, ly + 1);
        ly += 18;
      }
      y = ly + 10;
    }

    // hint / brief line
    const hint = hintId ? sc.objectives.find((o) => o.id === hintId)?.hint : "";
    const text = hint || (phase === "won" ? "Patient stable." : phase === "failed" ? endReason : sc.brief);
    const hy = Math.max(y + 8, H - 200);
    const hh = H - hy - 22;
    roundRect(c, pad - 8, hy, tw + 16, hh, 10);
    c.fillStyle = hint ? "rgba(255,170,40,0.16)" : "rgba(94,230,255,0.1)";
    c.fill();
    c.fillStyle = hint ? AMBER : CYAN;
    c.fillRect(pad - 8, hy, 5, hh);
    setFont(c, 700, 16);
    c.fillText(hint ? "HINT" : "BRIEF", pad + 6, hy + 12);
    setFont(c, hint ? 700 : 500, 23);
    c.fillStyle = hint ? AMBER : "rgba(225,245,250,0.85)";
    let ty = hy + 38;
    for (const l of wrap(c, text, tw - 14).slice(0, Math.floor((hh - 44) / 29))) {
      c.fillText(l, pad + 6, ty);
      ty += 29;
    }
    panelP.texture.needsUpdate = true;
  }

  // ---- center card (setup / brief / go / result)
  let cardKey = "";
  function cardSpec() {
    if (phase === "setup") return { kind: "info", title: sc.title, big: "", body: "Preparing the room…" };
    if (phase === "brief") {
      const left = BRIEF_S - briefT;
      if (!briefReady) return { kind: "info", title: sc.title, big: "", body: sc.brief, foot: "Read the brief, then press I'm ready" };
      return { kind: "info", title: sc.title, big: String(Math.max(1, Math.ceil(left))), body: sc.brief, foot: "Starting…" };
    }
    if (phase === "running" && goFlash > 0) return { kind: "info", title: "", big: "GO", body: "" };
    if (phase === "won") {
      return { kind: "win", title: "PATIENT STABLE", big: "", body: resolveText(sc.debrief?.win, ctx), foot: `Solved in ${endTime.toFixed(1)}s` };
    }
    if (phase === "failed") {
      return { kind: "fail", title: endReason || "FLATLINE", big: "", body: resolveText(sc.debrief?.fail, ctx), foot: "Patient lost" };
    }
    return null;
  }
  function drawCard(spec) {
    const c = cardP.ctx;
    const W = 768;
    const H = 520;
    const pad = 40;
    const style =
      spec.kind === "win"
        ? { bg: "rgba(6,40,22,0.86)", edge: "rgba(62,207,122,0.7)", accent: GREEN }
        : spec.kind === "fail"
          ? { bg: "rgba(48,8,10,0.86)", edge: "rgba(255,77,79,0.7)", accent: RED }
          : { bg: "rgba(4,30,40,0.84)" };
    drawFrame(c, W, H, style);
    c.textAlign = "center";
    c.textBaseline = "top";
    const accent = spec.kind === "win" ? GREEN : spec.kind === "fail" ? RED : CYAN;
    let y = pad;
    if (spec.title) {
      setFont(c, 800, spec.kind === "info" ? 40 : 50);
      c.fillStyle = spec.kind === "info" ? WHITE : accent;
      for (const l of wrap(c, spec.title, W - pad * 2).slice(0, 2)) {
        c.fillText(l, W / 2, y);
        y += spec.kind === "info" ? 48 : 58;
      }
      y += 10;
    }
    if (spec.big) {
      setFont(c, 900, spec.big === "GO" ? 200 : 150);
      c.fillStyle = accent;
      c.textBaseline = "middle";
      c.fillText(spec.big, W / 2, spec.title ? H - 130 : H / 2);
      c.textBaseline = "top";
    }
    if (spec.body) {
      setFont(c, 500, 30);
      c.fillStyle = "rgba(235,248,252,0.92)";
      const maxLines = spec.big ? 3 : 7;
      for (const l of wrap(c, spec.body, W - pad * 2).slice(0, maxLines)) {
        c.fillText(l, W / 2, y);
        y += 38;
      }
    }
    if (spec.foot && !spec.big) {
      setFont(c, 700, 24);
      c.fillStyle = accent;
      c.textBaseline = "bottom";
      c.fillText(spec.foot, W / 2, H - 30);
    } else if (spec.foot) {
      setFont(c, 600, 20);
      c.fillStyle = CYAN_DIM;
      c.textBaseline = "bottom";
      c.fillText(spec.foot, W / 2, H - 22);
    }
    cardP.texture.needsUpdate = true;
  }

  // ---- alert
  let alertKey = "";
  function drawAlert(a) {
    const c = alertP.ctx;
    const W = 640;
    const H = 190;
    drawFrame(c, W, H, { bg: "rgba(90,6,10,0.9)", edge: "rgba(255,90,90,0.9)", accent: "#ff6b6b" });
    c.textAlign = "center";
    c.textBaseline = "top";
    setFont(c, 800, 30);
    c.fillStyle = WHITE;
    c.fillText(a.title || "", W / 2, 20);
    setFont(c, 900, 84);
    c.fillStyle = "#ffd2d2";
    c.fillText(a.big || "", W / 2, 54);
    setFont(c, 600, 20);
    c.fillStyle = "rgba(255,230,230,0.85)";
    c.textBaseline = "bottom";
    c.fillText(a.sub || "", W / 2, H - 14);
    alertP.texture.needsUpdate = true;
  }

  function hideHud() {
    for (const m of planes) m.visible = false;
  }

  function tickHud(dt) {
    if (phase === "idle" || !sc || !ctx) {
      hideHud();
      return;
    }
    const L = arView?.getLayout?.();
    const a = arView?.getHudAlpha?.() ?? 0;
    if (!L || a <= 0) {
      hideHud();
      return;
    }
    layoutHud(L);

    // panel: redraw when what it shows changes
    const limit = sc.timeLimitSec;
    const rem = phase === "running" ? limit - t : limit;
    const pk = [phase, fmtClock(rem), Math.floor(rem) <= 8 ? 1 : 0, Object.keys(ctx.done).join(","), hintId, endReason, activeId()].join("|");
    if (pk !== panelKey) {
      panelKey = pk;
      drawPanel();
    }
    panelP.material.opacity = a;
    panelP.mesh.visible = true;

    if (vitalsMesh) {
      if (vitals?.changed) vitalsTex.needsUpdate = true;
      vitalsMesh.material.opacity = a * 0.95;
      vitalsMesh.visible = true;
    }

    const spec = cardSpec();
    if (spec) {
      const ck = JSON.stringify(spec);
      if (ck !== cardKey) {
        cardKey = ck;
        drawCard(spec);
      }
      const ended = phase === "won" || phase === "failed";
      const fade = phase === "running"
        ? Math.min(1, goFlash / 0.3)
        : ended
          ? Math.max(0, Math.min(1, 1 - (performance.now() - endedAt - 4000) / 700))
          : 1;
      cardP.material.opacity = a * fade;
      cardP.mesh.visible = fade > 0.01;
    } else cardP.mesh.visible = false;

    let al = null;
    if (phase === "running" && typeof sc.alert === "function" && lastState) {
      try {
        al = sc.alert(lastState, ctx);
      } catch {
        al = null;
      }
    }
    if (al && !(goFlash > 0)) {
      const ak = JSON.stringify(al);
      if (ak !== alertKey) {
        alertKey = ak;
        drawAlert(al);
      }
      alertP.material.opacity = a * (0.8 + 0.2 * Math.sin(t * 14));
      alertP.mesh.visible = true;
    } else alertP.mesh.visible = false;
    void dt;
  }

  // ---------------------------------------------------------------- engine
  function progress() {
    const req = sc.objectives.filter((o) => !o.bonus);
    const bonus = sc.objectives.filter((o) => o.bonus);
    const r = req.filter((o) => ctx.done[o.id]).length;
    const b = bonus.filter((o) => ctx.done[o.id]).length;
    return Math.min(1, (r + 0.5 * b) / Math.max(1, req.length));
  }

  const afterOk = (o) => {
    const a = o.after;
    if (!a) return true;
    return (Array.isArray(a) ? a : [a]).every((id) => ctx.done[id]);
  };
  // a look objective accumulates gaze only while it's eligible
  function lookEligible(o, state) {
    if (o.kind !== "look" || ctx.done[o.id] || !afterOk(o)) return false;
    try {
      return o.when ? !!o.when(state, ctx) : true;
    } catch {
      return false;
    }
  }
  // the objective the player should be working on (highlighted, and the one hints come from)
  function activeId() {
    if (!sc || !ctx || phase !== "running") return null;
    const open = sc.objectives.filter((o) => !ctx.done[o.id] && !o.bonus);
    return (open.find((o) => afterOk(o)) || open[0])?.id || null;
  }

  function objectiveDone(o, state) {
    if (o.kind === "look") return lookEligible(o, state) && (ctx.gaze[o.id] || 0) >= LOOK_S;
    if (o.kind === "act") return !!ctx.acted[o.act || o.id];
    return !!o.done?.(state, ctx);
  }

  function evaluate(state) {
    if (!state) return;
    // After the scenario ends you can still pick up the bonus objectives (no fail or time checks).
    if (phase === "won" || phase === "failed") {
      for (const o of sc.objectives) {
        if (!o.bonus || ctx.done[o.id]) continue;
        let ok = false;
        try {
          ok = objectiveDone(o, state);
        } catch {
          ok = false;
        }
        if (ok) {
          ctx.done[o.id] = true;
          ctx.doneAt[o.id] = t;
        }
      }
      return;
    }
    if (phase !== "running") return;
    ctx.t = t;
    for (const o of sc.objectives) {
      if (ctx.done[o.id]) continue;
      let ok = false;
      try {
        ok = objectiveDone(o, state);
      } catch {
        ok = false;
      }
      if (ok) {
        ctx.done[o.id] = true;
        ctx.doneAt[o.id] = t;
        idleT = 0;
        if (hintId === o.id) hintId = null;
      }
    }
    let failed = false;
    try {
      failed = sc.failIf ? sc.failIf(state, ctx) : false;
    } catch {
      failed = false;
    }
    if (failed) return end(false, typeof failed === "string" ? failed : "");
    if (sc.objectives.filter((o) => !o.bonus).every((o) => ctx.done[o.id])) return end(true);
    if (t >= sc.timeLimitSec) return end(false, "Time's up");
  }

  let endedAt = 0; // wall clock of the end, so the result card can get out of the way
  function end(won, reason) {
    phase = won ? "won" : "failed";
    endTime = t;
    endedAt = performance.now();
    endReason = reason || "";
    hintId = null;
    setVitals(won ? STABLE : FLATLINE);
    interact?.setGazeProgress?.(0);
    syncDom();
  }

  // ---------------------------------------------------------------- vitals -> patient
  let curVitals = { ...STABLE };
  const body = { rpm: 14, pallor: 0, bleed: -1 };
  function setVitals(v) {
    curVitals = { ...curVitals, ...v };
    safeVitals((x) => x.set(v));
  }
  function tickPatient(dt) {
    const P = stage?.patient;
    if (!P || phase === "idle") return;
    try {
      const v = curVitals;
      const flat = v.rhythm === "flatline";
      const rpmT = flat ? 0 : Math.min(24, Math.max(12, 12 + ((v.hr - 70) / 70) * 12));
      const palT = flat ? 1 : Math.min(1, Math.max(0, (110 - v.sys) / 55) * 0.75 + Math.max(0, (96 - v.spo2) / 10) * 0.25);
      const a = 1 - Math.exp(-dt / 1.2);
      body.rpm += (rpmT - body.rpm) * a;
      body.pallor += (palT - body.pallor) * a;
      P.setBreathing?.(body.rpm);
      P.setPallor?.(body.pallor);
      let lvl = 0;
      if (phase !== "setup" && phase !== "brief") {
        try {
          lvl = Number(sc?.bleeding?.(ctx)) || 0;
        } catch {
          lvl = 0;
        }
      }
      if (lvl !== body.bleed) {
        body.bleed = lvl;
        P.setBleeding?.(lvl);
      }
    } catch (e) {
      if (!tickPatient._warned) {
        tickPatient._warned = true;
        console.warn("[or] scenario patient coupling failed", e);
      }
    }
  }
  function resetWorld() {
    try {
      if (hooks?.isHeld?.("forceps")) hooks.releaseInstrument("forceps", { dur: 0.35, arc: 0 });
      for (const n of Object.keys(instruments?.meshes || {})) if (hooks?.isHeld?.(n)) hooks.releaseInstrument(n, { dur: 0.35, arc: 0 });
      interact?.setAlias?.(null);
      interact?.clearTags?.();
      interact?.setGazeProgress?.(0);
      stage?.patient?.reset?.();
      body.rpm = 14;
      body.pallor = 0;
      body.bleed = -1;
      curVitals = { ...STABLE };
    } catch (e) {
      console.warn("[or] scenario world reset failed", e);
    }
  }

  // ---------------------------------------------------------------- gaze + clicks
  function tickGaze(dt) {
    const ended = phase === "won" || phase === "failed";
    if (!(phase === "running" || ended) || !interact || !lastState) {
      interact?.setGazeProgress?.(0);
      return;
    }
    let show = 0;
    for (const o of sc.objectives) {
      if (ended && !o.bonus) continue; // after the end only bonus looks still count
      if (!lookEligible(o, lastState)) continue;
      if (interact.gazeOn(o.look || [])) {
        ctx.gaze[o.id] = (ctx.gaze[o.id] || 0) + dt;
        show = Math.max(show, Math.min(1, ctx.gaze[o.id] / LOOK_S));
      }
    }
    interact.setGazeProgress(show);
  }

  function targetSpec(key) {
    if (!sc || !ctx || !(phase === "running" || phase === "won" || phase === "failed")) return null;
    const T = sc.targets || {};
    const fn = T[key] || (key.startsWith("instrument:") ? T["instrument:*"] : null);
    if (typeof fn !== "function") return null;
    try {
      return fn(lastState || {}, ctx, key) || null;
    } catch {
      return null;
    }
  }
  interact?.setProvider?.({
    describe: (key) => targetSpec(key),
    click(key) {
      const spec = targetSpec(key);
      if (!spec?.action) return null;
      if (spec.allowed === false) return { ok: false, message: spec.why || "Not now" };
      let message = "";
      try {
        message = spec.run?.(world) || "";
      } catch (e) {
        console.warn("[or] scenario action failed", e);
      }
      if (spec.latch) ctx.acted[spec.latch] = true;
      idleT = 0;
      if (hintId && ctx.done[hintId] !== true) hintId = null;
      evaluate(lastState);
      return { ok: true, message: message || "Done." };
    },
  });

  function seen(state) {
    if (!state) return;
    const m = maxLogId(state);
    if (m > seenLogMax) {
      seenLogMax = m;
      if (phase === "running") {
        idleT = 0;
        hintId = null;
      }
    }
  }

  async function waitRobotIdle(myToken) {
    const until = Date.now() + SETUP_IDLE_TIMEOUT_MS;
    while (Date.now() < until) {
      if (myToken !== token) return;
      const s = await getState();
      seen(s);
      if (!s?.robot?.currentTask && s?.robot?.status !== "busy") return;
      await sleep(150);
    }
  }

  async function runCommands(list, myToken, waitIdle) {
    for (const cmd of list || []) {
      if (myToken !== token) return;
      const res = await post(cmd.type, cmd.args || {});
      seen(res?.state);
      if (!res?.ok) console.warn(`[or] scenario setup ${cmd.type}: ${res?.message}`);
      if (waitIdle && /^robot\.(hand|return)_instrument$/.test(cmd.type)) await waitRobotIdle(myToken);
    }
  }

  async function start(id) {
    try {
      const next = getScenario(id);
      if (!next) return;
      const myToken = ++token;
      safeVitals((v) => v.audio.enable()); // first: still inside the click's user gesture
      resetWorld();
      sc = next;
      ctx = { t: 0, logMark: 0, done: {}, doneAt: {}, acted: {}, gaze: {}, mem: {}, isCT };
      t = 0;
      briefT = 0;
      briefReady = false;
      goFlash = 0;
      idleT = 0;
      hintId = null;
      endReason = "";
      panelKey = cardKey = alertKey = "";
      phase = "setup";
      menuOpen = false;
      showMessage("");
      syncDom();
      try {
        arView?.setOverride?.({ view: "surgeon", stepIndex: sc.step, panels: { steps: false, diagram: false }, suggested: null });
      } catch (e) {
        console.warn("[or] scenario override failed", e);
      }
      setVitals(STABLE);
      safeVitals((v) => v.showInRoom?.(true));

      try {
        const res = await post("system.reset_all");
        seen(res?.state);
        if (myToken !== token) return;
        await sleep(250); // let the scene settle the reset before the arm moves again
        await runCommands(sc.setup, myToken, true);
      } catch (e) {
        if (myToken !== token) return;
        if (!(e instanceof ServerDown)) console.warn("[or] scenario setup failed", e);
        stop();
        menuOpen = true;
        showMessage(e instanceof ServerDown ? OFFLINE_MSG : "Scenario setup failed.");
        syncDom();
        return;
      }
      if (myToken !== token) return;
      try {
        sc.onStart?.(world, ctx);
      } catch (e) {
        console.warn("[or] scenario onStart failed", e);
      }
      phase = "brief";
      briefT = 0;
      syncDom();
    } catch (e) {
      console.warn("[or] scenario start failed", e);
    }
  }

  function go() {
    const myToken = token;
    phase = "running";
    t = 0;
    goFlash = GO_FLASH_S;
    syncDom();
    ctx.logMark = Math.max(seenLogMax, maxLogId(lastState));
    try {
      sc.goWorld?.(world, ctx);
    } catch (e) {
      console.warn("[or] scenario goWorld failed", e);
    }
    if (sc.onGo?.length) {
      runCommands(sc.onGo, myToken, false).catch((e) => {
        if (myToken !== token) return;
        stop();
        menuOpen = true;
        showMessage(e instanceof ServerDown ? OFFLINE_MSG : "Scenario setup failed.");
        syncDom();
      });
    }
  }

  function stop() {
    try {
      token++;
      phase = "idle";
      hintId = null;
      hideHud();
      try {
        arView?.setOverride?.(null);
      } catch (e) {
        console.warn("[or] scenario override clear failed", e);
      }
      resetWorld();
      setVitals(STABLE);
      safeVitals((v) => v.audio.disable());
      syncDom();
    } catch (e) {
      console.warn("[or] scenario stop failed", e);
    }
  }

  function update(state) {
    try {
      lastState = state;
      seen(state);
      evaluate(state);
    } catch (e) {
      console.warn("[or] scenario update failed", e);
    }
  }

  function tick(dt) {
    try {
      dt = Math.min(Math.max(Number(dt) || 0, 0), 0.25);
      if (phase === "brief") {
        if (briefReady) briefT += dt;
        if (briefReady && briefT >= BRIEF_S) go();
      } else if (phase === "won" || phase === "failed") {
        tickGaze(dt);
        evaluate(lastState);
      }
      if (phase === "running") {
        t += dt;
        goFlash = Math.max(0, goFlash - dt);
        idleT += dt;
        if (idleT >= IDLE_HINT_S && !hintId) {
          const id = activeId();
          const next = (id && sc.objectives.find((o) => o.id === id)) || sc.objectives.find((o) => !ctx.done[o.id]);
          if (next?.hint) hintId = next.id;
        }
        tickGaze(dt);
        evaluate(lastState);
        if (phase === "running") {
          let target = null;
          try {
            target = sc.vitals?.(t, progress(), ctx);
          } catch {
            target = null;
          }
          if (target) setVitals(target);
        }
      }
      if (sc && ctx && phase !== "idle") {
        try {
          sc.onTick?.(world, ctx, dt);
        } catch {
          /* ignore */
        }
      }
      tickPatient(dt);
      tickHud(dt);
    } catch (e) {
      if (!tick._warned) {
        tick._warned = true;
        console.warn("[or] scenario tick failed", e);
      }
    }
  }

  syncDom();
  // How much slower the arm should move right now (1 = normal).
  function armTimeScale() {
    // Only the scripted wrong-instrument hand is slowed; once the arm is stopped, normal speed again.
    if (!sc || !(phase === "brief" || phase === "running") || ctx?.done?.stop) return 1;
    return sc.armSlowdown || 1;
  }

  function openMenu() {
    if (phase !== "idle") return;
    menuOpen = true;
    showMessage("");
    syncDom();
  }

  return { update, tick, start, stop, armTimeScale, openMenu };
}
