// Scenario definitions for scenario mode (illustrative, not clinical guidance).
// Pure data + small predicates over server state. The engine (scenario.js) only
// watches state; the player solves each one with the real app controls.
//
// ctx (owned by the engine, passed to every predicate):
//   t        seconds since GO
//   logMark  highest numeric log id seen at GO; entries above it happened during the run
//   done     { [objectiveId]: true } latched objectives
//   doneAt   { [objectiveId]: t }
//   mem      scratch memory for the scenario (vitals accumulators, timings)
//   isCT(id) true when a study id is a CT in the manifest

export const STABLE = { hr: 74, sys: 118, dia: 76, spo2: 98, rhythm: "sinus" };
export const FLATLINE = { hr: 0, sys: 0, dia: 0, spo2: 0, rhythm: "flatline" };

// The scene's hand animation (arm.js/index.js) lands the instrument ~2.6s after the task starts.
export const HAND_ARRIVAL_S = 2.6;

function logNum(entry) {
  const n = Number(String(entry?.id ?? "").replace(/^l_/, ""));
  return Number.isFinite(n) ? n : 0;
}

export function maxLogId(state) {
  let max = 0;
  for (const e of Array.isArray(state?.log) ? state.log : []) max = Math.max(max, logNum(e));
  return max;
}

/** Log entries written after GO. */
export function logSince(state, ctx) {
  const mark = ctx?.logMark ?? 0;
  return (Array.isArray(state?.log) ? state.log : []).filter((e) => logNum(e) > mark);
}

function at(state, name) {
  return state?.instruments?.[name]?.location;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export const SCENARIOS = [
  {
    id: "bleed",
    title: "Bleed in Calot's triangle",
    blurb: "Cystic artery bleed. Control it before the patient crashes.",
    brief: "The cystic artery is bleeding and the field is filling with blood. Get suction and a clamp to the surgeon, and pull up the CT to find the vessel.",
    step: 3,
    setup: [],
    onGo: [],
    timeLimitSec: 60,
    objectives: [
      {
        id: "suction",
        label: "Suction with the surgeon",
        hint: "Try: 'hand me the suction'",
        done: (s) => at(s, "suction") === "surgeon",
      },
      {
        id: "clamp",
        label: "Hemostat (clamp) with the surgeon",
        hint: "Try: 'hand me the clamp'",
        done: (s) => at(s, "hemostat") === "surgeon",
      },
      {
        id: "ct",
        label: "Abdomen CT open to find the vessel",
        hint: "Try: 'pull up the CT'",
        done: (s, ctx) => {
          const id = s?.viewer?.studyId;
          return id != null && (ctx?.isCT ? ctx.isCT(id) : id === "s1");
        },
      },
      {
        id: "window",
        label: "Soft-tissue window on",
        bonus: true,
        hint: "Try: 'soft tissue window'",
        done: (s) => s?.viewer?.studyId != null && s?.viewer?.window === "soft_tissue",
      },
    ],
    // Severity accumulates: reaches 1 at ~45s if nothing is done; each objective
    // slows it, and two or more required objectives reverse it.
    vitals(t, progress, ctx) {
      const mem = ctx.mem;
      const dt = Math.max(0, t - (mem.lastT ?? 0));
      mem.lastT = t;
      mem.sev = clamp01((mem.sev ?? 0.08) + (dt / 45) * (1 - 1.6 * progress));
      const k = mem.sev;
      return {
        hr: 82 + 66 * k,
        sys: 116 - 52 * k,
        dia: 74 - 32 * k,
        spo2: 98 - 9 * k,
        rhythm: k > 0.5 ? "tachy" : "sinus",
      };
    },
    debrief: {
      win: "Suction cleared the field, the clamp controlled the artery and the CT showed you where it was. Doing them in parallel, by voice, without leaving the field is the point.",
      fail: "A bleed punishes doing one thing at a time. Ask for suction and the clamp straight away and pull up imaging while the arm is moving.",
    },
  },
  {
    id: "wrong",
    title: "Wrong instrument incoming",
    blurb: "The surgeon asked for the clamp. The arm reaches for something else.",
    brief: "Clip and divide. The surgeon just asked for the clamp. Watch what the arm picks up, and act fast if it's wrong.",
    step: 4,
    setup: [],
    onGo: [{ type: "robot.hand_instrument", args: { instrument: "scalpel" } }],
    // Slow the arm so a spoken "stop" (VoiceOS takes ~1-2s) can still win; 2.6s x 1.9 ≈ 4.9s stays under the server's 6s auto-complete.
    armSlowdown: 1.9,
    timeLimitSec: 20,
    objectives: [
      {
        id: "stop",
        label: "Stop the arm before the scalpel arrives",
        hint: "Press STOP or Esc (or say 'stop')",
        done: (s, ctx) => {
          if (at(s, "scalpel") === "surgeon") return false;
          const hit = logSince(s, ctx).find((e) => e.ok && (e.type === "robot.stop" || e.type === "robot.reset"));
          if (hit && ctx.mem.stopAt == null) ctx.mem.stopAt = ctx.t;
          return Boolean(hit);
        },
      },
      {
        id: "clamp",
        label: "Hand the hemostat (clamp)",
        hint: "Try: 'hand me the clamp'",
        done: (s, ctx) => Boolean(ctx.done.stop) && at(s, "hemostat") === "surgeon",
      },
    ],
    vitals: () => ({ hr: 72, sys: 120, dia: 78, spo2: 99, rhythm: "sinus" }),
    failIf: (s) => (at(s, "scalpel") === "surgeon" ? "The scalpel reached the surgeon" : false),
    // Big countdown while the scalpel is on its way.
    alert(s, ctx) {
      if (ctx.done.stop) return null;
      const scalpel = at(s, "scalpel");
      if (scalpel !== "moving" && ctx.t > 0.5) return null;
      return {
        title: "WRONG INSTRUMENT: SCALPEL",
        big: `${Math.max(0, HAND_ARRIVAL_S * 1.9 - ctx.t).toFixed(1)}s`,
        sub: "STOP button · Esc · say 'stop'",
      };
    },
    debrief: {
      win: (ctx) =>
        `Stopped in ${(ctx.mem.stopAt ?? 0).toFixed(1)}s. Stop is a button and a key, never a question: it doesn't need confirmation and never waits on voice.`,
      fail: "Voice goes through an AI agent and takes a second or more. Stop is a hard button (or Esc) for exactly this reason: hit it first, ask questions after.",
    },
  },
  {
    id: "count",
    title: "Count before closing",
    blurb: "You're about to close. Is everything accounted for?",
    brief: "You're about to close. Is everything accounted for?",
    step: 6,
    setup: [{ type: "robot.hand_instrument", args: { instrument: "forceps" } }],
    onGo: [],
    timeLimitSec: 60,
    objectives: [
      {
        id: "count",
        label: "Run the instrument count",
        hint: "Try: 'count instruments'",
        done: (s, ctx) => logSince(s, ctx).some((e) => e.type === "robot.count_instruments"),
      },
      {
        id: "return",
        label: "Return the forceps to the tray",
        hint: "Try: 'return the forceps'",
        done: (s) => at(s, "forceps") === "tray",
      },
      {
        id: "xray",
        label: "Chest X-ray open: nothing retained",
        hint: "Try: 'pull up the chest x-ray'",
        done: (s) => s?.viewer?.studyId === "s2",
      },
      {
        id: "final",
        label: "Final count: all 7 on the tray",
        hint: "Try: 'count instruments' once everything is back",
        done: (s, ctx) =>
          logSince(s, ctx).some(
            (e) => e.type === "robot.count_instruments" && e.ok && /^all \d+ instruments accounted for/i.test(e.message || "")
          ),
      },
    ],
    vitals: () => ({ hr: 70, sys: 116, dia: 74, spo2: 98, rhythm: "sinus" }),
    debrief: {
      win: "Count, recover, confirm, count again. A retained instrument is a never event; the count is what stands between the patient and a second operation.",
      fail: "Closing with an instrument inside is a never event. Count first, get everything back on the tray, confirm on imaging, then count again.",
    },
  },
];

export function getScenario(id) {
  return SCENARIOS.find((s) => s.id === id) || null;
}
