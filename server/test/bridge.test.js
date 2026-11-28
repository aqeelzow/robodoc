import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { COMMAND, NO_STUDY_MESSAGE, UNKNOWN_MESSAGE } from "../../shared/commands.js";
import { isEstopPhrase, pushToTalkCancelsNow } from "../../shared/estop.js";
import fixture from "../../shared/fixtures/state.json" with { type: "json" };
import { createApp, manifestPath } from "../index.js";
import { parseCommand } from "../parser.js";
import { createStore } from "../state.js";
import { loadManifest } from "../studies.js";

const manifest = loadManifest(manifestPath);
const ctStudy = manifest.studies.find((study) => study.id === "s1");
const sliceCount = ctStudy.slices.length;
const middleSlice = Math.floor((sliceCount - 1) / 2);
const NOW = () => new Date("2026-11-28T16:00:00-05:00");

function store() {
  return createStore({ manifest, now: NOW });
}

function dispatch(subject, type, args = {}, source = "manual") {
  return subject.dispatch({ type, args, source });
}

test("fixture is the mid-case snapshot the other tracks render against", () => {
  assert.equal(fixture.viewer.studyId, "s1");
  assert.equal(fixture.viewer.sliceIndex, 30);
  assert.equal(fixture.viewer.zoom, 1.5);
  assert.equal(fixture.viewer.window, "soft_tissue");
  assert.equal(fixture.instruments.scalpel.location, "surgeon");
  assert.equal(fixture.robot.currentTask, null);
  assert.deepEqual(fixture.robot.queue, []);
  assert.equal(fixture.ar.overlayVisible, false);
  assert.equal(fixture.patient.name, "Jordan Rivera");
});

test("manifest has the Tuesday CT stack and today's chest X-ray", () => {
  assert.equal(manifest.studies.length, 2);
  const ct = manifest.studies.find((study) => study.id === "s1");
  const xr = manifest.studies.find((study) => study.id === "s2");
  assert.equal(ct.modality, "CT");
  assert.equal(ct.date, "2026-11-24");
  assert.equal(ct.slices.length, 36);
  assert.equal(ct.windows.soft_tissue[0], 60);
  assert.equal(xr.modality, "XR");
  assert.equal(xr.date, "2026-11-28");
  assert.equal(xr.slices.length, 1);
});

test("clean state starts with every instrument on the tray and no scan", () => {
  const state = store().getState();
  assert.equal(state.patient.id, "p1");
  assert.equal(state.robot.status, "idle");
  assert.equal(state.robot.pose, "home");
  assert.equal(state.viewer.studyId, null);
  assert.equal(state.ar.overlayVisible, false);
  assert.deepEqual(state.log, []);
  for (const instrument of Object.values(state.instruments)) {
    assert.equal(instrument.location, "tray");
  }
});

test("robot hands, rejects a second request, then completes", () => {
  const subject = store();
  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" }, "voice");
  assert.equal(handed.ok, true);
  assert.equal(handed.message, "Handing scalpel to surgeon.");
  assert.equal(handed.state.robot.status, "busy");
  assert.equal(handed.state.instruments.scalpel.location, "moving");
  assert.equal(handed.state.robot.pose, "above_slot_0");
  assert.equal(handed.state.robot.currentTask.action, "hand");

  const rejected = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "forceps" });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.message, "Still handing the scalpel, ask again in a moment.");
  assert.equal(rejected.state.instruments.forceps.location, "tray");

  const done = subject.complete(handed.task.id);
  assert.equal(done.ok, true);
  assert.equal(done.message, "Scalpel is with the surgeon.");
  assert.equal(done.state.instruments.scalpel.location, "surgeon");
  assert.equal(done.state.robot.status, "idle");
  assert.equal(done.state.robot.pose, "home");
  assert.equal(done.state.robot.currentTask, null);

  const again = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" });
  assert.equal(again.ok, false);
  assert.equal(again.message, "The scalpel is already with you.");
});

test("synonyms map onto the instrument enum", () => {
  const cases = [
    ["clamp", "hemostat"],
    ["needle holder", "needle_driver"],
    ["tweezers", "forceps"],
    ["knife", "scalpel"],
    ["blade", "scalpel"],
  ];
  for (const [spoken, id] of cases) {
    const subject = store();
    const result = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: spoken });
    assert.equal(result.ok, true, spoken);
    assert.equal(result.state.robot.currentTask.instrument, id);
    assert.equal(result.state.instruments[id].location, "moving");
  }
});

test("stop puts a moving instrument back and reset clears a stopped arm", () => {
  const subject = store();
  dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "forceps" });
  const stopped = dispatch(subject, COMMAND.STOP);
  assert.equal(stopped.ok, true);
  assert.match(stopped.message, /Stopped\. The forceps are back on the tray\./);
  assert.equal(stopped.state.robot.status, "idle");
  assert.equal(stopped.state.robot.pose, "home");
  assert.equal(stopped.state.instruments.forceps.location, "tray");
  assert.equal(stopped.state.robot.currentTask, null);

  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "suction" });
  assert.equal(handed.ok, true);
  assert.equal(handed.state.robot.status, "busy");
  const reset = dispatch(subject, COMMAND.RESET);
  assert.equal(reset.message, "All instruments are back on the tray.");
  assert.equal(reset.state.robot.status, "idle");
  assert.equal(reset.state.robot.pose, "home");
  assert.equal(reset.state.instruments.suction.location, "tray");
});

test("ctrl+alt cancels a handoff only while the arm is already moving", () => {
  assert.equal(pushToTalkCancelsNow("busy"), true);
  assert.equal(pushToTalkCancelsNow("idle"), false);
  assert.equal(pushToTalkCancelsNow("stopped"), false);
});

test("a spoken stop from VoiceOS does not move the arm", () => {
  const subject = store();
  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" }, "voice");
  const voiceStop = dispatch(subject, COMMAND.STOP, {}, "voice");
  assert.equal(voiceStop.ok, true);
  assert.equal(voiceStop.message, "");
  assert.equal(voiceStop.logEntry, null);
  assert.equal(voiceStop.state.robot.status, "busy");
  assert.equal(voiceStop.state.robot.currentTask.id, handed.task.id);
  assert.equal(voiceStop.state.instruments.scalpel.location, "moving");
  assert.equal(voiceStop.state.log.length, handed.state.log.length);
});

test("after estop the next spoken instrument still hands", () => {
  assert.equal(isEstopPhrase("Stop!"), true);
  assert.equal(isEstopPhrase("please freeze the arm"), true);
  assert.equal(isEstopPhrase("halt"), true);
  assert.equal(isEstopPhrase("nonstop"), false);
  assert.equal(isEstopPhrase("hand me the scalpel"), false);
  assert.deepEqual(parseCommand("please stop right now"), { type: COMMAND.STOP, args: {} });

  const subject = store();
  dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" });
  const stopped = dispatch(subject, COMMAND.STOP, {}, "estop");
  assert.equal(stopped.state.robot.status, "idle");
  assert.equal(stopped.state.robot.pose, "home");
  assert.equal(stopped.state.instruments.scalpel.location, "tray");
  assert.equal(stopped.state.robot.currentTask, null);

  const next = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "suction" }, "voice");
  assert.equal(next.ok, true);
  assert.equal(next.message, "Handing suction to surgeon.");
  assert.equal(next.state.robot.status, "busy");
  assert.equal(next.state.instruments.suction.location, "moving");
  assert.equal(next.state.instruments.scalpel.location, "tray");
});

test("POST /api/estop cancels a handoff without a request body", async () => {
  const server = createApp({ manifest, timeoutMs: 5000, now: NOW, quiet: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const events = await fetch(`${base}/api/events`);
    const reader = events.body.getReader();
    await reader.read();

    await fetch(`${base}/api/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Hand me the scalpel." }),
    });
    await reader.read();

    const started = Date.now();
    const stopped = await fetch(`${base}/api/estop`, { method: "POST" }).then((response) => response.json());
    const elapsed = Date.now() - started;
    assert.equal(stopped.ok, true);
    assert.match(stopped.message, /Stopped\. The scalpel is back on the tray\./);
    assert.equal(stopped.state.robot.status, "idle");
    assert.equal(stopped.state.robot.pose, "home");
    assert.equal(stopped.state.instruments.scalpel.location, "tray");
    assert.equal(stopped.state.robot.currentTask, null);
    assert.ok(elapsed < 500, `estop took ${elapsed}ms`);

    const pushed = new TextDecoder().decode((await reader.read()).value);
    assert.match(pushed, /"status":"idle"/);
    assert.match(pushed, /"source":"estop"/);
    await reader.cancel();

    const next = await fetch(`${base}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: COMMAND.HAND_INSTRUMENT, args: { instrument: "suction" }, source: "voice" }),
    }).then((response) => response.json());
    assert.equal(next.ok, true);
    assert.equal(next.message, "Handing suction to surgeon.");
    assert.equal(next.state.robot.status, "busy");
    assert.equal(next.state.instruments.suction.location, "moving");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("return is the mirror of hand", () => {
  const subject = store();
  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "retractor" });
  subject.complete(handed.task.id);
  const early = dispatch(subject, COMMAND.RETURN_INSTRUMENT, { instrument: "scissors" });
  assert.equal(early.message, "The scissors are already on the tray.");

  const returning = dispatch(subject, COMMAND.RETURN_INSTRUMENT, { instrument: "retractor" });
  assert.equal(returning.message, "Returning retractor to the tray.");
  assert.equal(returning.state.instruments.retractor.location, "moving");
  const rejected = dispatch(subject, COMMAND.RETURN_INSTRUMENT, { instrument: "retractor" });
  assert.equal(rejected.message, "Still returning the retractor, ask again in a moment.");
  const done = subject.complete(returning.task.id);
  assert.equal(done.message, "Retractor is back on the tray.");
  assert.equal(done.state.instruments.retractor.location, "tray");
});

test("count is the headline line, including a full tray", () => {
  const subject = store();
  assert.equal(dispatch(subject, COMMAND.COUNT_INSTRUMENTS).message, "All 7 instruments accounted for.");
  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" });
  subject.complete(handed.task.id);
  assert.equal(
    dispatch(subject, COMMAND.COUNT_INSTRUMENTS).message,
    "6 of 7 on the tray. Scalpel is with the surgeon.",
  );
});

test("studies resolve by weekday, today, latest, and ambiguity", () => {
  const subject = store();
  const listed = dispatch(subject, COMMAND.LIST_STUDIES);
  assert.equal(listed.message, "Two studies: CT abdomen from Tuesday, chest X-ray from today.");

  const ct = dispatch(subject, COMMAND.OPEN_STUDY, { modality: "CT", when: "tuesday" });
  assert.equal(ct.ok, true);
  assert.equal(ct.message, "Opening the CT abdomen from Tuesday.");
  assert.equal(ct.state.viewer.studyId, "s1");
  assert.equal(ct.state.viewer.sliceIndex, middleSlice);
  assert.equal(ct.state.viewer.zoom, 1);
  assert.equal(ct.state.viewer.window, "default");

  const ambiguous = dispatch(subject, COMMAND.OPEN_STUDY, {});
  assert.equal(ambiguous.ok, false);
  assert.equal(ambiguous.message, "Which one? CT abdomen from Tuesday, or chest X-ray from today.");

  const latest = dispatch(subject, COMMAND.OPEN_STUDY, { when: "latest" });
  assert.equal(latest.state.viewer.studyId, "s2");
  const today = dispatch(subject, COMMAND.OPEN_STUDY, { modality: "XR", bodyPart: "chest", when: "today" });
  assert.equal(today.message, "Opening the chest X-ray from today.");
  const missing = dispatch(subject, COMMAND.OPEN_STUDY, { when: "yesterday" });
  assert.equal(missing.message, "I couldn't find that study.");
});

test("slices, zoom, window, and the empty-viewer guard", () => {
  const subject = store();
  assert.equal(dispatch(subject, COMMAND.SLICE, { delta: 1 }).message, NO_STUDY_MESSAGE);

  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s1" });
  const middle = dispatch(subject, COMMAND.SLICE, { position: "middle" });
  assert.equal(middle.state.viewer.sliceIndex, middleSlice);
  assert.equal(middle.message, `Slice ${middleSlice + 1} of ${sliceCount}.`);
  const forward = dispatch(subject, COMMAND.SLICE, { delta: 10 });
  assert.equal(forward.state.viewer.sliceIndex, middleSlice + 10);
  assert.equal(forward.message, `Slice ${middleSlice + 11} of ${sliceCount}.`);
  const first = dispatch(subject, COMMAND.SLICE, { position: "first" });
  assert.equal(dispatch(subject, COMMAND.SLICE, { delta: -1 }).message, "Already on the first slice.");
  assert.equal(first.state.viewer.sliceIndex, 0);

  const zoomed = dispatch(subject, COMMAND.ZOOM, { action: "in", region: "upper_right" });
  assert.equal(zoomed.message, "Zoomed into the upper right.");
  assert.equal(zoomed.state.viewer.zoom, 1.5);
  assert.deepEqual(zoomed.state.viewer.pan, { x: 0.5, y: -0.5 });
  dispatch(subject, COMMAND.ZOOM, { action: "out" });
  assert.deepEqual(subject.getState().viewer.pan, { x: 0, y: 0 });
  assert.equal(subject.getState().viewer.zoom, 1);

  let level = 1;
  for (let i = 0; i < 8; i += 1) {
    level = dispatch(subject, COMMAND.ZOOM, { action: "in" }).state.viewer.zoom;
  }
  assert.equal(level, 8);

  assert.equal(dispatch(subject, COMMAND.WINDOW, { preset: "soft tissue" }).message, "Soft tissue window.");
  const missing = dispatch(subject, COMMAND.WINDOW, { preset: "brain" });
  assert.match(missing.message, /doesn't have a brain window/);
  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s2" });
  assert.equal(dispatch(subject, COMMAND.SLICE, { delta: 1 }).message, "X-rays only have one image.");
  assert.equal(subject.getState().ar.overlayVisible, false);
});

test("overlay requires a CT and closes with the study", () => {
  const subject = store();
  assert.equal(dispatch(subject, COMMAND.TOGGLE_OVERLAY, { visible: true }).message, "Open a CT first.");
  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s1" });
  assert.equal(dispatch(subject, COMMAND.TOGGLE_OVERLAY, { visible: true }).message, "Overlay on.");
  assert.equal(subject.getState().ar.overlayVisible, true);
  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s2" });
  assert.equal(subject.getState().ar.overlayVisible, false);
  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s1" });
  dispatch(subject, COMMAND.TOGGLE_OVERLAY, { visible: true });
  assert.equal(dispatch(subject, COMMAND.CLOSE).message, "Study closed.");
  assert.equal(subject.getState().viewer.studyId, null);
  assert.equal(subject.getState().ar.overlayVisible, false);
});

test("reset all restores the case and clears the log", () => {
  const subject = store();
  const handed = dispatch(subject, COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" });
  subject.complete(handed.task.id);
  dispatch(subject, COMMAND.OPEN_STUDY, { studyId: "s1" });
  dispatch(subject, COMMAND.TOGGLE_OVERLAY, { visible: true });
  const reset = dispatch(subject, COMMAND.RESET_ALL);
  assert.equal(reset.message, "Reset. Ready for the next case.");
  assert.equal(reset.state.viewer.studyId, null);
  assert.equal(reset.state.instruments.scalpel.location, "tray");
  assert.equal(reset.state.robot.status, "idle");
  assert.equal(reset.state.ar.overlayVisible, false);
  assert.deepEqual(reset.state.log, []);
});

test("the log keeps the last 50 entries", () => {
  const subject = store();
  for (let i = 0; i < 60; i += 1) dispatch(subject, COMMAND.COUNT_INSTRUMENTS);
  const log = subject.getState().log;
  assert.equal(log.length, 50);
  assert.equal(log.at(0).id, "l_11");
  assert.equal(log.at(-1).id, "l_60");
  assert.equal(log.at(-1).type, COMMAND.COUNT_INSTRUMENTS);
});

test("parser understands the demo phrases", () => {
  const expected = [
    ["Pull up Jordan's CT from Tuesday.", COMMAND.OPEN_STUDY, { modality: "CT", when: "tuesday" }],
    ["Go to the middle.", COMMAND.SLICE, { position: "middle" }],
    ["Zoom into the upper right.", COMMAND.ZOOM, { action: "in", region: "upper_right" }],
    ["Switch to soft tissue window.", COMMAND.WINDOW, { preset: "soft_tissue" }],
    ["Show the overlay.", COMMAND.TOGGLE_OVERLAY, { visible: true }],
    ["Hide the hologram.", COMMAND.TOGGLE_OVERLAY, { visible: false }],
    ["Go forward ten slices.", COMMAND.SLICE, { delta: 10 }],
    ["Go back five slices.", COMMAND.SLICE, { delta: -5 }],
    ["next slice", COMMAND.SLICE, { delta: 1 }],
    ["slice 12", COMMAND.SLICE, { index: 11 }],
    ["Hand me the scalpel.", COMMAND.HAND_INSTRUMENT, { instrument: "scalpel" }],
    ["Hand me the clamp.", COMMAND.HAND_INSTRUMENT, { instrument: "hemostat" }],
    ["Return the scalpel.", COMMAND.RETURN_INSTRUMENT, { instrument: "scalpel" }],
    ["Stop!", COMMAND.STOP, {}],
    ["Count instruments.", COMMAND.COUNT_INSTRUMENTS, {}],
    ["count", COMMAND.COUNT_INSTRUMENTS, {}],
    ["Reset.", COMMAND.RESET, {}],
    ["reset view", COMMAND.RESET_VIEW, {}],
    ["reset all", COMMAND.RESET_ALL, {}],
    ["Show me today's chest X-ray.", COMMAND.OPEN_STUDY, { modality: "XR", bodyPart: "chest", when: "today" }],
    ["close", COMMAND.CLOSE, {}],
  ];
  for (const [text, type, args] of expected) {
    assert.deepEqual(parseCommand(text), { type, args }, text);
  }
  assert.equal(parseCommand("please file the taxes"), null);
});

test("the demo script's phrases drive the case in order", () => {
  const subject = store();
  const say = (text) => {
    const parsed = parseCommand(text);
    assert.ok(parsed, text);
    return subject.dispatch({ ...parsed, source: "manual" });
  };

  assert.match(say("Pull up Jordan's CT from Tuesday.").message, /CT abdomen from Tuesday/);
  assert.equal(say("Go to the middle.").state.viewer.sliceIndex, middleSlice);
  const zoomed = say("Zoom into the upper right.");
  assert.equal(zoomed.state.viewer.pan.x, 0.5);
  assert.equal(zoomed.state.viewer.pan.y, -0.5);
  assert.match(say("Switch to soft tissue window.").message, /Soft tissue/);
  assert.equal(say("Show the overlay.").state.ar.overlayVisible, true);
  assert.equal(say("Go forward ten slices.").state.viewer.sliceIndex, middleSlice + 10);

  const handed = say("Hand me the scalpel.");
  const busy = say("Hand me the forceps.");
  assert.equal(busy.ok, false);
  assert.equal(busy.message, "Still handing the scalpel, ask again in a moment.");
  subject.complete(handed.task.id);
  assert.match(say("Stop!").message, /Stopped/);
  assert.equal(say("Count instruments.").message, "6 of 7 on the tray. Scalpel is with the surgeon.");

  const xray = say("Show me today's chest X-ray.");
  assert.equal(xray.state.viewer.studyId, "s2");
  assert.equal(xray.state.ar.overlayVisible, false);
  const returning = say("Return the scalpel.");
  subject.complete(returning.task.id);
  assert.equal(say("Count instruments.").message, "All 7 instruments accounted for.");
  assert.equal(say("reset all").state.log.length, 0);
});

test("unknown text is spoken back and recorded", () => {
  const subject = store();
  const result = subject.dispatch({ type: "unknown", args: { text: "huh" }, source: "manual" });
  assert.equal(result.ok, false);
  assert.equal(result.message, UNKNOWN_MESSAGE);
  assert.equal(result.state.log.at(-1).ok, false);
});

test("reset all cancels a handoff that has not finished", async () => {
  const server = createApp({ manifest, timeoutMs: 80, now: NOW, quiet: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Hand me the scalpel." }),
    });
    const reset = await fetch(`${base}/api/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "reset all" }),
    }).then((response) => response.json());
    assert.equal(reset.state.instruments.scalpel.location, "tray");
    await new Promise((resolve) => setTimeout(resolve, 150));
    const after = await fetch(`${base}/api/state`).then((response) => response.json());
    assert.equal(after.instruments.scalpel.location, "tray");
    assert.equal(after.robot.status, "idle");
    assert.deepEqual(after.log, []);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("HTTP command, text, SSE, and the 6 second fallback", async () => {
  const server = createApp({ manifest, timeoutMs: 60, now: NOW, quiet: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  try {
    const events = await fetch(`${base}/api/events`);
    const reader = events.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /event: state/);
    assert.match(first, /"studyId":null/);

    const handed = await fetch(`${base}/api/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Hand me the scalpel." }),
    }).then((response) => response.json());
    assert.equal(handed.ok, true);
    assert.equal(handed.state.robot.status, "busy");

    const pushed = new TextDecoder().decode((await reader.read()).value);
    assert.match(pushed, /event: state/);
    assert.match(pushed, /event: log/);
    await reader.cancel();

    await new Promise((resolve) => setTimeout(resolve, 120));
    const after = await fetch(`${base}/api/state`).then((response) => response.json());
    assert.equal(after.instruments.scalpel.location, "surgeon");
    assert.equal(after.robot.status, "idle");
    assert.equal(after.log.at(-1).source, "timeout");

    const stopped = await fetch(`${base}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: COMMAND.STOP, args: {}, source: "manual" }),
    }).then((response) => response.json());
    assert.equal(stopped.ok, true);

    const reset = await fetch(`${base}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: COMMAND.RESET_ALL, source: "manual" }),
    }).then((response) => response.json());
    assert.deepEqual(reset.state.log, []);

    const bad = await fetch(`${base}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(bad.status, 400);
  } finally {
    server.close();
    await once(server, "close");
  }
});
