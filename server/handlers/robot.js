import { COMMAND, capitalize, instrumentLabel, resolveInstrument } from "../../shared/commands.js";

const PLURAL = new Set(["forceps", "scissors"]);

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
  const verb = task.action === "return" ? "returning" : "handing";
  return `Still ${verb} the ${instrumentLabel(task.instrument)}, ask again in a moment.`;
}

function isBusy(state) {
  return state.robot.status === "busy" && state.robot.currentTask != null;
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

function startTask(state, action, instrumentId, ctx) {
  const next = structuredClone(state);
  const task = {
    id: ctx.allocTaskId(),
    action,
    instrument: instrumentId,
    startedAt: ctx.nowMs,
  };
  next.instruments[instrumentId].location = "moving";
  delete next.robot.stoppedTask;
  next.robot.status = "busy";
  next.robot.currentTask = task;
  next.robot.pose = action === "hand" ? `above_slot_${next.instruments[instrumentId].slot}` : "handoff";
  const message = action === "hand"
    ? `Handing ${instrumentLabel(instrumentId)} to surgeon.`
    : `Returning ${instrumentLabel(instrumentId)} to the tray.`;
  return { ok: true, message, state: next, task, clearTask: false };
}

function hand(state, args, ctx) {
  if (args?.instrument == null || args.instrument === "") {
    return fail(state, "Tell me which instrument.");
  }
  const instrumentId = resolveInstrument(args.instrument);
  if (!instrumentId) return fail(state, `I don't have a ${args.instrument} on the tray.`);
  if (isBusy(state)) return fail(state, busyMessage(state));
  const location = state.instruments[instrumentId].location;
  if (location === "surgeon") return fail(state, `The ${instrumentLabel(instrumentId)} ${be([instrumentId])} already with you.`);
  if (location !== "tray") return fail(state, busyMessage(state));
  return startTask(state, "hand", instrumentId, ctx);
}

function returnInstrument(state, args, ctx) {
  if (args?.instrument == null || args.instrument === "") {
    return fail(state, "Tell me which instrument.");
  }
  const instrumentId = resolveInstrument(args.instrument);
  if (!instrumentId) return fail(state, `I don't have a ${args.instrument} on the tray.`);
  if (isBusy(state)) return fail(state, busyMessage(state));
  const location = state.instruments[instrumentId].location;
  if (location === "tray") return fail(state, `The ${instrumentLabel(instrumentId)} ${be([instrumentId])} already on the tray.`);
  if (location !== "surgeon") return fail(state, busyMessage(state));
  return startTask(state, "return", instrumentId, ctx);
}

function count(state) {
  const ids = Object.keys(state.instruments);
  const onTray = bySlot(state, ids.filter((id) => state.instruments[id].location === "tray"));
  const withSurgeon = bySlot(state, ids.filter((id) => state.instruments[id].location === "surgeon"));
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
    const task = state.robot.currentTask;
    const outbound = task?.action !== "return";
    const direction = outbound ? "to the surgeon" : "back to the tray";
    sentences.push(`${namesOf(moving)} ${verb} on the way ${direction}.`);
  }
  return { ok: true, message: sentences.join(" "), state };
}

function stop(state) {
  const next = structuredClone(state);
  const task = next.robot.currentTask;
  next.robot.status = "stopped";
  next.robot.currentTask = null;
  if (!task) {
    delete next.robot.stoppedTask;
    return { ok: true, message: "Stopped.", state: next, clearTask: true };
  }
  // Remember what was interrupted so robot.resume can pick it up again.
  next.robot.stoppedTask = { action: task.action, instrument: task.instrument };

  const back = task.action === "hand" ? "tray" : "surgeon";
  if (next.instruments[task.instrument].location === "moving") {
    next.instruments[task.instrument].location = back;
  }
  const where = back === "tray" ? "on the tray" : "with you";
  return {
    ok: true,
    message: `Stopped. The ${instrumentLabel(task.instrument)} ${be([task.instrument])} back ${where}.`,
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
  if (interrupted) {
    const where = next.instruments[interrupted.instrument]?.location;
    const ready = interrupted.action === "hand" ? where === "tray" : where === "surgeon";
    if (ready) {
      const started = startTask(next, interrupted.action, interrupted.instrument, ctx);
      return { ...started, message: `Resuming. ${started.message}` };
    }
  }
  return { ok: true, message: "Resumed. The arm is ready.", state: next, clearTask: true };
}

export function handleRobot(state, type, args, ctx) {
  switch (type) {
    case COMMAND.HAND_INSTRUMENT:
      return hand(state, args, ctx);
    case COMMAND.RETURN_INSTRUMENT:
      return returnInstrument(state, args, ctx);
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

export function completeTask(state, taskId) {
  const task = state.robot.currentTask;
  if (!task || task.id !== taskId) {
    const message = task ? "That task is already finished." : "The arm isn't moving.";
    return { ok: false, message, state };
  }
  const next = structuredClone(state);
  const destination = task.action === "hand" ? "surgeon" : "tray";
  next.instruments[task.instrument].location = destination;
  next.robot.status = "idle";
  next.robot.pose = "home";
  next.robot.currentTask = null;
  const label = capitalize(instrumentLabel(task.instrument));
  const message = destination === "surgeon"
    ? `${label} is with the surgeon.`
    : `${label} is back on the tray.`;
  return { ok: true, message, state: next, clearTask: true };
}
