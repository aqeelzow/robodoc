// Patient-monitor vitals: 512x256 canvas (ECG + pleth + numbers), WebAudio beeps,
// and a mirror onto the anesthesia cart screen in the room.
import * as THREE from "three";

const W = 512, H = 256;
const DEFAULTS = { hr: 72, sys: 118, dia: 76, spo2: 98, rhythm: "sinus" };
const G = (x, c, w, a) => a * Math.exp(-((x - c) * (x - c)) / (2 * w * w));

// synthetic PQRST, phase p in [0,1) -> about [-0.3, 1]
function ecg(p, narrow) {
  const k = narrow ? 0.75 : 1;
  return (
    G(p, 0.18, 0.025, 0.14) + // P
    G(p, 0.3, 0.008 * k, -0.12) + // Q
    G(p, 0.325, 0.009 * k, 1.0) + // R
    G(p, 0.35, 0.008 * k, -0.22) + // S
    G(p, 0.55, 0.05 * k, 0.26) // T
  );
}
// pleth pulse: sharp rise, dicrotic bump, decay
function pleth(p) {
  return G(p, 0.12, 0.07, 1) + G(p, 0.38, 0.08, 0.28);
}

export function createVitals(stage) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  const target = { ...DEFAULTS };
  const cur = { ...DEFAULTS };
  const api = { canvas, changed: false };

  let phase = 0; // beat phase 0..1
  let beatFlash = 0;
  let sweepX = 0;
  let lastX = 0;
  let lastEy = null, lastPy = null;
  let accum = 0;
  let clock = 0;
  const FPS = 30;

  const ECG_Y = 78, ECG_A = 52, PL_Y = 215, PL_A = 42, TRACE_W = 330;

  function rhythmOf() { return target.rhythm; }
  function alarming() {
    return rhythmOf() === "flatline" || cur.hr > 120 || cur.sys < 90 || cur.spo2 < 90;
  }

  // ---------- audio ----------
  let actx = null, master = null, flatOsc = null, flatGain = null, audioOn = false;
  function ensureAudio() {
    if (actx) return true;
    try {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return false;
      actx = new AC();
      master = actx.createGain();
      master.gain.value = 0.15;
      master.connect(actx.destination);
      flatGain = actx.createGain();
      flatGain.gain.value = 0;
      flatOsc = actx.createOscillator();
      flatOsc.type = "sine";
      flatOsc.frequency.value = 1000;
      flatOsc.connect(flatGain).connect(master);
      flatOsc.start();
      return true;
    } catch (e) {
      actx = null;
      return false;
    }
  }
  function beep() {
    if (!audioOn || !actx || actx.state !== "running") return;
    try {
      const f = 600 + (Math.min(100, Math.max(80, cur.spo2)) - 80) * 14; // 80% -> 600, 100% -> 880
      const t = actx.currentTime;
      const o = actx.createOscillator();
      const g = actx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(1, t + 0.008);
      g.gain.setValueAtTime(1, t + 0.05);
      g.gain.linearRampToValueAtTime(0, t + 0.07);
      o.connect(g).connect(master);
      o.start(t);
      o.stop(t + 0.08);
    } catch (e) { /* ignore */ }
  }
  function updateFlatTone() {
    if (!actx || !flatGain) return;
    const on = audioOn && target.rhythm === "flatline";
    try {
      flatGain.gain.setTargetAtTime(on ? 0.6 : 0, actx.currentTime, 0.03);
    } catch (e) { /* ignore */ }
  }
  api.audio = {
    enable() {
      try {
        if (!ensureAudio()) return;
        audioOn = true;
        if (actx.state !== "running") actx.resume().catch(() => {});
        updateFlatTone();
      } catch (e) { /* ignore */ }
    },
    disable() {
      audioOn = false;
      try {
        if (!actx) return;
        updateFlatTone();
        if (actx.state === "running") setTimeout(() => { if (!audioOn) actx.suspend().catch(() => {}); }, 120);
      } catch (e) { /* ignore */ }
    },
  };

  // ---------- drawing ----------
  function clearStrip(x0, x1) {
    ctx.fillStyle = "#000";
    ctx.fillRect(x0, 0, x1 - x0, H);
  }

  function drawStatic() {
    ctx.fillStyle = "#000";
    ctx.fillRect(TRACE_W, 0, W - TRACE_W, H);
    const flash = alarming() && Math.floor(clock * 2.5) % 2 === 0;
    const flat = target.rhythm === "flatline";
    ctx.textBaseline = "alphabetic";
    // divider
    ctx.fillStyle = "#1c2a1c";
    ctx.fillRect(TRACE_W + 4, 8, 1, H - 16);
    const x = TRACE_W + 18;

    // HR
    ctx.font = "bold 13px monospace";
    ctx.fillStyle = "#2fe06b";
    ctx.fillText("HR", x, 22);
    ctx.font = "bold 58px monospace";
    ctx.fillStyle = flat || (flash && cur.hr > 120) ? "#1b5a2e" : "#2fe06b";
    ctx.fillText(flat ? "0" : String(Math.round(cur.hr)), x, 72);
    // heart
    ctx.font = "bold 22px sans-serif";
    ctx.fillStyle = beatFlash > 0 ? "#ff4a4a" : "#4a1a1a";
    ctx.fillText("♥", x + 118, 28);

    // NIBP
    ctx.font = "bold 13px monospace";
    ctx.fillStyle = "#ddd";
    ctx.fillText("NIBP", x, 98);
    ctx.font = "bold 36px monospace";
    ctx.fillStyle = flash && cur.sys < 90 ? "#552" : cur.sys < 90 ? "#ff6a5a" : "#f2f2f2";
    ctx.fillText(Math.round(cur.sys) + "/" + Math.round(cur.dia), x, 136);

    // SpO2
    ctx.font = "bold 13px monospace";
    ctx.fillStyle = "#38d8f0";
    ctx.fillText("SpO2", x, 164);
    ctx.font = "bold 50px monospace";
    ctx.fillStyle = flash && cur.spo2 < 90 ? "#145560" : "#38d8f0";
    ctx.fillText(String(Math.round(cur.spo2)), x, 212);
    ctx.font = "bold 18px monospace";
    ctx.fillText("%", x + 78, 212);

    // alarm tag
    if (flat) {
      ctx.fillStyle = flash ? "#ff2a2a" : "#6a1010";
      ctx.fillRect(TRACE_W + 14, 224, 160, 26);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 18px monospace";
      ctx.fillText("ASYSTOLE", x + 2, 243);
    } else if (alarming()) {
      ctx.fillStyle = flash ? "#ff2a2a" : "#6a1010";
      ctx.fillRect(TRACE_W + 14, 224, 90, 26);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 18px monospace";
      ctx.fillText("ALARM", x + 2, 243);
    }
    // labels on traces
    ctx.fillStyle = "#2fe06b";
    ctx.font = "bold 11px monospace";
    ctx.fillText("II", 6, 14);
    ctx.fillStyle = "#e8d44a";
    ctx.fillText("PLETH", 6, 150);
  }

  function drawTrace(dt) {
    const adv = Math.max(1, Math.round(dt * 110)); // px per redraw (~110 px/s)
    const flat = target.rhythm === "flatline";
    const narrow = target.rhythm === "tachy";
    const hz = Math.max(0.3, cur.hr / 60);
    const nx = sweepX + adv;
    const steps = Math.min(adv, 12);
    // erase ahead of the sweep (the erase bar)
    ctx.fillStyle = "#000";
    ctx.fillRect(sweepX, 0, adv + 14, 160);
    ctx.fillRect(sweepX, 160, adv + 14, H - 160);

    for (let i = 1; i <= steps; i++) {
      const x = sweepX + (adv * i) / steps;
      if (x >= TRACE_W) break;
      // phase advances with horizontal time (110 px/s)
      const stepDt = adv / steps / 110;
      const p0 = phase;
      phase += stepDt * hz;
      if (phase >= 1) {
        phase -= 1;
        if (!flat) { beatFlash = 0.18; beep(); }
      }
      void p0;
      const amp = cur.sys < 90 ? 0.7 : 1;
      const ey = flat ? ECG_Y + Math.sin(clock * 40) * 0.4 : ECG_Y - ecg(phase, narrow) * ECG_A;
      const py = flat ? PL_Y : PL_Y - pleth((phase + 0.0) % 1) * PL_A * amp * (cur.spo2 < 90 ? 0.8 : 1);
      if (lastEy === null) { lastEy = ey; lastPy = py; lastX = x; }
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#2fe06b";
      ctx.beginPath(); ctx.moveTo(lastX, lastEy); ctx.lineTo(x, ey); ctx.stroke();
      ctx.strokeStyle = "#e8d44a";
      ctx.beginPath(); ctx.moveTo(lastX, lastPy); ctx.lineTo(x, py); ctx.stroke();
      lastX = x; lastEy = ey; lastPy = py;
    }
    sweepX = nx;
    if (sweepX >= TRACE_W) {
      sweepX = 0;
      lastEy = null;
      // clear the first strip so the new sweep starts clean
    }
  }

  // ---------- state ----------
  api.set = function set(t) {
    if (!t) return;
    for (const k of ["hr", "sys", "dia", "spo2"]) if (Number.isFinite(t[k])) target[k] = t[k];
    if (t.rhythm === "sinus" || t.rhythm === "tachy" || t.rhythm === "flatline") target.rhythm = t.rhythm;
    updateFlatTone();
  };

  let external = false;
  function step_(dt) {
    dt = Math.min(Math.max(dt || 0, 0), 0.25);
    clock += dt;
    api.changed = false;
    // ease values (~1.5s time constant feel)
    const a = 1 - Math.exp(-dt / 0.6);
    for (const k of ["hr", "sys", "dia", "spo2"]) cur[k] += (target[k] - cur[k]) * a;
    if (target.rhythm === "flatline") cur.hr += (0 - cur.hr) * a;
    if (beatFlash > 0) beatFlash -= dt;
    accum += dt;
    if (accum < 1 / FPS) return;
    const step = accum;
    accum = 0;
    drawTrace(step);
    drawStatic();
    api.changed = true;
    if (texture && api.changed) texture.needsUpdate = true;
  }
  api.tick = (dt) => { external = true; step_(dt); };

  // ---------- in-room mirror ----------
  let texture = null, screen = null, origMat = null, basicMat = null, roomOn = false;
  function findScreen() {
    if (screen) return screen;
    if (stage && stage.anesthesiaScreen) screen = stage.anesthesiaScreen;
    else if (stage && stage.scene && stage.scene.traverse) {
      stage.scene.traverse((o) => { if (!screen && o.name === "anesthesiaScreen") screen = o; });
    }
    return screen;
  }
  api.showInRoom = function showInRoom(on) {
    try {
      const s = findScreen();
      if (!s) return;
      if (on && !roomOn) {
        if (!texture) {
          texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          basicMat = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
        }
        origMat = s.material;
        s.material = basicMat;
        texture.needsUpdate = true;
        roomOn = true;
      } else if (!on && roomOn) {
        s.material = origMat;
        roomOn = false;
      }
    } catch (e) { /* ignore */ }
  };

  // initial paint
  clearStrip(0, W);
  drawStatic();
  api.changed = true;
  if (stage && stage.onFrame) stage.onFrame((dt) => { if (!external) step_(dt); }); // self-driven unless the caller ticks
  api.showInRoom(true);
  return api;
}
