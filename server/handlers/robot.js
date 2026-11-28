import { COMMAND, capitalize, instrumentLabel, resolveInstrument } from "../../shared/commands.js";

const PLURAL = new Set(["forceps", "scissors"]);
export const QUEUE_MAX = 3;

function be(ids) {
  if (ids.length !== 1) return "are";
  return PLURAL.has(ids[0]) ? "are" : "is";
}

function fail(state, message) {
  return { ok: false, message, state };
}

function busyMessage(state) {
  const task = state.robot.currentTask;
  if (!task) return "The arm is busy. Ask again in a moment.";
  if (task.action === "swap") {
    return `Still swapping the ${instrumentLabel(task.take)} for the ${instrumentLabel(task.instrument)}, ask again in a moment.`;
  }
  const verb = task.action === "return" ? "returning" : "handing";
  return `Still ${verb} the ${instrumentLabel(task.instrument)}, ask again in a moment.`;
}

function isBusy(state) {
  return state.robot.status === "busy" && state.robot.currentTask != null;
}

function queueOf(state) {
  return Array.isArray(state.robot.queue) ? state.robot.queue : [];
}

function namesOf(ids) {
  const labels = ids.map((id) => instrumentLabel(id));
  if (labels.length === 0) return "";
  if (labels.length === 1) return capitalize(labels[0]);
  if (labels.length === 2) return `${capitalize(labels[0])} and ${labels[1]}`;
  return `${capitalize(labels[0])}, ${labels.slice(1, -1).join(", ")}, and ${labels.at(-1)}`;
}

function bySlot(state, ids) {
  return ids.slice().sort((a, b) => state.instruments[a].slot - state.instruments[b].slot);
}

/** Where each instrument ends up once a job finishes. */
function applyJob(locs, job) {
  if (job.action === "hand") locs[job.instrument] = "surgeon";
  else if (job.action === "return") locs[job.instrument] = "tray";
  else if (job.action === "swap") {
    locs[job.instrument] = "surgeon";
    locs[job.take] = "tray";
  }
  return locs;
}

/** Instrument locations after the current task and every queued job have finished. */
function projectedLocations(state, { includeQueue = true } = {}) {
  const locs = {};
  for (const [id, inst] of Object.entries(state.instruments)) locs[id] = inst.location;
  if (state.robot.currentTask) applyJob(locs, state.robot.currentTask);
  if (includeQueue) for (const job of queueOf(state)) applyJob(locs, job);
  return locs;
}

/**
 * Why a job can't run against the projected `locs`, or null if it can.
 * The live state words the reply ("already with you" vs "already on the way to you").
 */
function whyNot(state, locs, job) {
  const now = (id) => state.instruments[id].location;
  const label = (id) => instrumentLabel(id);
  const needTray = (id) => {
    if (locs[id] === "tray") return null;
    if (locs[id] === "surgeon") {
      return now(id) === "surgeon"
        ? `The ${label(id)} ${be([id])} already with you.`
        : `The ${label(id)} ${be([id])} already on the way to you.`;
    }
    return busyMessage(state);
  };
  const needSurgeon = (id) => {
    if (locs[id] === "surgeon") return null;
    if (locs[id] === "tray") {
      return now(id) === "tray"
        ? `The ${label(id)} ${be([id])} already on the tray.`
        : `The ${label(id)} ${be([id])} already going back to the tray.`;
    }
    return busyMessage(state);
  };
  if (job.action === "hand") return needTray(job.instrument);
  if (job.action === "return") return needSurgeon(job.instrument);
  if (job.action === "swap") {
    if (job.instrument === job.take) return "I can't hand you and take back the same instrument.";
    return needTray(job.instrument) ?? needSurgeon(job.take);
  }
  return "I don't know that command.";
}

function jobPhrase(job) {
  if (job.action === "swap") return `hand the ${instrumentLabel(job.instrument)} and take the ${instrumentLabel(job.take)}`;
  return `${job.action} the ${instrumentLabel(job.instrument)}`;
}

function startMessage(job) {
  if (job.action === "swap") {
    return `Handing ${instrumentLabel(job.instrument)} and taking back the ${instrumentLabel(job.take)}.`;
  }
  return job.action === "hand"
    ? `Handing ${instrumentLabel(job.instrument)} to surgeon.`
    : `Returning ${instrumentLabel(job.instrument)} to the tray.`;
}

function startTask(state, job, ctx) {
  const next = structuredClone(state);
  const task = {
    id: ctx.allocTaskId(),
    action: job.action,
    instrument: job.instrument,
    ...(job.action === "swap" ? { take: job.take } : {}),
    startedAt: ctx.nowMs,
  };
  // A swap's take instrument stays "surgeon" until the swap completes.
  next.instruments[job.instrument].location = "moving";
  delete next.robot.stoppedTask;
  next.robot.status = "busy";
  next.robot.currentTask = task;
  if (!Array.isArray(next.robot.queue)) next.robot.queue = [];
  next.robot.pose = job.action === "return" ? "handoff" : `above_slot_${next.instruments[job.instrument].slot}`;
  return { ok: true, message: startMessage(job), state: next, task, clearTask: false };
}

/** Start the job now, queue it behind the current task, or explain why not. */
function request(state, job, ctx) {
  if (!isBusy(state)) {
    const reason = whyNot(state, projectedLocations(state), job);
    if (reason) return fail(state, reason);
    return startTask(state, job, ctx);
  }
  const queue = queueOf(state);
  if (queue.length >= QUEUE_MAX) return fail(state, "The queue is full. Ask again in a moment.");
  const reason = whyNot(state, projectedLocations(state), job);
  if (reason) return fail(state, reason);
  const before = queue.length ? queue.at(-1) : state.robot.currentTask;
  const next = structuredClone(state);
  next.robot.queue = [...queue, { action: job.action, instrument: job.instrument, ...(job.take ? { take: job.take } : {}) }];
  // "after the hemostat" reads wrong when the job itself names the hemostat
  const when = before.instrument === job.instrument || before.instrument === job.take
    ? "next"
    : `after the ${instrumentLabel(before.instrument)}`;
  return {
    ok: true,
    message: `Queued: ${jobPhrase(job)} ${when}.`,
    state: next,
  };
}

function single(state, args, action, ctx) {
  if (args?.instrument == null || args.instrument === "") {
    return fail(state, "Tell me which instrument.");
  }
  const instrumentId = resolveInstrument(args.instrument);
  if (!instrumentId) return fail(state, `I don't have a ${args.instrument} on the tray.`);
  return request(state, { action, instrument: instrumentId }, ctx);
}

function swap(state, args, ctx) {
  const missing = (v) => v == null || v === "";
  if (missing(args?.give) || missing(args?.take)) {
    return fail(state, "Tell me which instrument to hand and which to take back.");
  }
  const give = resolveInstrument(args.give);
  if (!give) return fail(state, `I don't have a ${args.give} on the tray.`);
  const take = resolveInstrument(args.take);
  if (!take) return fail(state, `I don't know a ${args.take}.`);
  return request(state, { action: "swap", instrument: give, take }, ctx);
}

function count(state) {
  const ids = Object.keys(state.instruments);
  const task = state.robot.currentTask;
  const comingBack = task?.action === "swap" && state.instruments[task.take]?.location === "surgeon" ? task.take : null;
  const onTray = bySlot(state, ids.filter((id) => state.instruments[id].location === "tray"));
  const withSurgeon = bySlot(state, ids.filter((id) => state.instruments[id].location === "surgeon" && id !== comingBack));
  const moving = bySlot(state, ids.filter((id) => state.instruments[id].location === "moving"));
  const total = ids.length;

  if (onTray.length === total) {
    return { ok: true, message: `All ${total} instruments accounted for.`, state };
  }

  const sentences = [`${onTray.length} of ${total} on the tray.`];
  if (withSurgeon.length) {
    sentences.push(`${namesOf(withSurgeon)} ${be(withSurgeon)} with the surgeon.`);
  }
  if (moving.length) {
    const verb = be(moving);
    const outbound = task?.action !== "return";
    const direction = outbound ? "to the surgeon" : "back to the tray";
    const back = comingBack ? `, and the ${instrumentLabel(comingBack)} is coming back` : "";
    sentences.push(`${namesOf(moving)} ${verb} on the way ${direction}${back}.`);
  }
  return { ok: true, message: sentences.join(" "), state };
}

function stop(state) {
  const next = structuredClone(state);
  const task = next.robot.currentTask;
  const hadQueue = queueOf(next).length > 0;
  // "stopped" lets the UI offer RESUME, but it does not lock the arm: a new hand/return/swap still runs.
  next.robot.status = "stopped";
  next.robot.pose = "home";
  next.robot.currentTask = null;
  next.robot.queue = []; // safety: a stop never leaves work waiting to start on its own
  const queueNote = hadQueue ? " Queue cleared." : "";
  if (!task) {
    delete next.robot.stoppedTask;
    return { ok: true, message: `Stopped.${queueNote}`, state: next, clearTask: true };
  }
  // Remember what was interrupted so robot.resume can pick it up again.
  next.robot.stoppedTask = {
    action: task.action,
    instrument: task.instrument,
    ...(task.action === "swap" ? { take: task.take } : {}),
  };

  const back = task.action === "return" ? "surgeon" : "tray";
  if (next.instruments[task.instrument].location === "moving") {
    next.instruments[task.instrument].location = back;
  }
  const where = back === "tray" ? "on the tray" : "with you";
  return {
    ok: true,
    message: `Stopped. The ${instrumentLabel(task.instrument)} ${be([task.instrument])} back ${where}.${queueNote}`,
    state: next,
    clearTask: true,
  };
}

function reset(state) {
  const next = structuredClone(state);
  for (const instrument of Object.values(next.instruments)) {
    instrument.location = "tray";
  }
  next.robot.status = "idle";
  next.robot.pose = "home";
  next.robot.currentTask = null;
  next.robot.queue = [];
  delete next.robot.stoppedTask;
  return {
    ok: true,
    message: "All instruments are back on the tray.",
    state: next,
    clearTask: true,
  };
}

function resume(state, ctx) {
  if (state.robot.status !== "stopped") return fail(state, "The arm isn't stopped.");
  const next = structuredClone(state);
  const interrupted = next.robot.stoppedTask;
  delete next.robot.stoppedTask;
  next.robot.status = "idle";
  next.robot.queue = [];
  if (interrupted && next.instruments[interrupted.instrument]) {
    const job = { action: interrupted.action, instrument: interrupted.instrument, take: interrupted.take };
    if (!whyNot(next, projectedLocations(next), job)) {
      const started = startTask(next, job, ctx);
      return { ...started, message: `Resuming. ${started.message}` };
    }
  }
  return { ok: true, message: "Resumed. The arm is ready.", state: next, clearTask: true };
}

export function handleRobot(state, type, args, ctx) {
  switch (type) {
    case COMMAND.HAND_INSTRUMENT:
      return single(state, args, "hand", ctx);
    case COMMAND.RETURN_INSTRUMENT:
      return single(state, args, "return", ctx);
    case COMMAND.SWAP_INSTRUMENT:
      return swap(state, args, ctx);
    case COMMAND.COUNT_INSTRUMENTS:
      return count(state);
    case COMMAND.STOP:
      return stop(state);
    case COMMAND.RESUME:
      return resume(state, ctx);
    case COMMAND.RESET:
      return reset(state);
    default:
      return fail(state, "I don't know that command.");
  }
}

function doneMessage(task) {
  const label = (id) => `${capitalize(instrumentLabel(id))} ${be([id])}`;
  if (task.action === "swap") {
    return `${label(task.instrument)} with the surgeon. ${label(task.take)} back on the tray.`;
  }
  return task.action === "hand" ? `${label(task.instrument)} with the surgeon.` : `${label(task.instrument)} back on the tray.`;
}

/**
 * Finish the current task, then start the next queued job that still makes sense.
 * Jobs whose preconditions no longer hold are dropped (and named in the log message).
 */
export function completeTask(state, taskId, ctx) {
  const task = state.robot.currentTask;
  if (!task || task.id !== taskId) {
    const message = task ? "That task is already finished." : "The arm isn't moving.";
    return { ok: false, message, state };
  }
  const next = structuredClone(state);
  const locs = {};
  applyJob(locs, task);
  for (const [id, location] of Object.entries(locs)) next.instruments[id].location = location;
  next.robot.status = "idle";
  next.robot.pose = "home";
  next.robot.currentTask = null;
  const queue = queueOf(next).slice();
  next.robot.queue = [];
  const parts = [doneMessage(task)];

  while (queue.length && ctx) {
    const job = queue.shift();
    next.robot.queue = queue.slice();
    const reason = whyNot(next, projectedLocations(next, { includeQueue: false }), job);
    if (reason) {
      parts.push(`Skipped ${jobPhrase(job)}: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`);
      continue;
    }
    const started = startTask(next, job, ctx);
    parts.push(started.message);
    return { ok: true, message: parts.join(" "), state: started.state, task: started.task, clearTask: true };
  }
  next.robot.queue = [];
  return { ok: true, message: parts.join(" "), state: next, clearTask: true };
}
