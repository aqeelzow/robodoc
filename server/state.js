import fixture from "../shared/fixtures/state.json" with { type: "json" };
import { COMMAND, UNKNOWN_MESSAGE } from "../shared/commands.js";
import { handleImaging, handleOverlay } from "./handlers/imaging.js";
import { completeTask, handleRobot } from "./handlers/robot.js";
import { handleResetAll } from "./handlers/system.js";
import { calendarIso, createCleanState } from "./studies.js";

function maxNumericId(items, prefix) {
  let max = 0;
  for (const item of items) {
    if (typeof item?.id !== "string" || !item.id.startsWith(prefix)) continue;
    const value = Number(item.id.slice(prefix.length));
    if (Number.isFinite(value)) max = Math.max(max, value);
  }
  return max;
}

function route(state, type, args, ctx) {
  if (type === COMMAND.RESET_ALL) return handleResetAll(ctx.manifest);
  if (typeof type === "string" && type.startsWith("robot.")) return handleRobot(state, type, args, ctx);
  if (typeof type === "string" && type.startsWith("imaging.")) return handleImaging(state, type, args, ctx);
  if (type === COMMAND.TOGGLE_OVERLAY) return handleOverlay(state, args, ctx);
  if (type === "unknown") return { ok: false, message: UNKNOWN_MESSAGE, state };
  return { ok: false, message: "I don't know that command.", state };
}

/**
 * Owns the live OR state.
 * `robot.queue` holds up to 3 hand/return/swap jobs waiting behind the current task.
 */
export function createStore({ manifest, now = () => new Date(), initial = "clean" }) {
  let state = initial === "fixture" ? structuredClone(fixture) : createCleanState(manifest);
  let logSeq = maxNumericId(state.log, "l_");
  let taskSeq = maxNumericId(state.robot.currentTask ? [state.robot.currentTask] : [], "t_");

  const SOURCES = new Set(["voice", "manual", "scene", "timeout", "estop"]);

  function context() {
    const nowDate = now();
    return {
      manifest,
      studies: manifest.studies,
      nowMs: nowDate.getTime(),
      todayIso: calendarIso(nowDate),
      allocTaskId: () => `t_${++taskSeq}`,
    };
  }

  function withLog(result, type, args, source, nowMs) {
    if (result.replace) {
      state = result.state;
      return {
        ok: result.ok,
        message: result.message,
        state,
        logEntry: null,
        task: null,
        clearTask: true,
      };
    }
    const entry = {
      id: `l_${++logSeq}`,
      ts: nowMs,
      source,
      type: type || "unknown",
      args: args ?? {},
      ok: result.ok,
      message: result.message,
    };
    state = {
      ...result.state,
      log: [...result.state.log, entry].slice(-50),
    };
    return {
      ok: result.ok,
      message: result.message,
      state,
      logEntry: entry,
      task: result.task ?? null,
      clearTask: Boolean(result.clearTask),
    };
  }

  return {
    getState() {
      return state;
    },
    dispatch(command = {}) {
      const type = command.type;
      const args = command.args ?? {};
      const source = SOURCES.has(command.source) ? command.source : "manual";
      const ctx = context();
      // Spoken "stop" from VoiceOS is ignored. Ctrl+Alt, the STOP button, and the text box still cancel.
      if (type === COMMAND.STOP && source === "voice") {
        return { ok: true, message: "", state, logEntry: null, task: null, clearTask: false };
      }
      const result = route(state, type, args, ctx);
      return withLog(result, type, args, source, ctx.nowMs);
    },
    complete(taskId, source = "scene") {
      const ctx = context();
      const result = completeTask(state, taskId, ctx);
      return withLog(result, "robot.complete", { taskId }, source, ctx.nowMs);
    },
  };
}
