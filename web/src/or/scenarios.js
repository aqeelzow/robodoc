// Scenario definitions for scenario mode (illustrative, not clinical guidance).
// Pure data + small predicates. The engine (scenario.js) watches server state, runs
// the gaze tests and routes in-world clicks here; the player uses the real voice /
// text commands for everything the robot or imaging does.
//
// Objective kinds (the HUD shows an icon per kind):
//   look  done when any of `look` keys has been near the view center for LOOK_S
//         (cumulative), once `after` (objective id or ids) is done and `when` holds
//   act   done when ctx.acted[o.act] is latched by a click handler in `targets`
//   say   done(state, ctx) predicate over server state (commands)
//
// targets[key](state, ctx) -> { name?, action, allowed, why?, run(world), latch? }
//   describes what a click on `key` does right now; the engine shows it in the
//   tooltip and, if allowed, calls run(world) and latches ctx.acted[latch].
//
// ctx (owned by the engine): t, logMark, done, doneAt, acted, gaze, mem, isCT(id)
// world: { patient, interact, instruments, hooks }

export const STABLE = { hr: 74, sys: 118, dia: 76, spo2: 98, rhythm: "sinus" };
export const FLATLINE = { hr: 0, sys: 0, dia: 0, spo2: 0, rhythm: "flatline" };

export const LOOK_S = 0.6;

// The scene's hand animation (arm.js/index.js) lands the instrument ~2.6s after the task starts.
export const HAND_ARRIVAL_S = 2.6;

// Everything inside the opening counts as "the field".
export const FIELD_KEYS = ["field", "bleed", "liver", "gallbladder", "cysticDuct", "cysticArtery"];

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
export const inHand = (state, name) => at(state, name) === "surgeon";

function isCTOpen(state, ctx) {
  const id = state?.viewer?.studyId;
  return id != null && (ctx?.isCT ? ctx.isCT(id) : id === "s1");
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// ------------------------------------------------------------------ bleed
const BLEED_RATE = 1 / 125; // severity per second while bleeding (0.08 -> collapse 0.85 in ~95s)
const RECOVER_RATE = 1 / 9;
const COLLAPSE = 0.85;

// First click on the blood or the artery: you've found the bleed.
function findAction(ctx) {
  return {
    action: "find the bleed",
    allowed: true,
    latch: "find",
    run() {
      return "Found it: the cystic artery is bleeding. Get the suction.";
    },
  };
}

function clampAction(s, ctx) {
  if (!ctx.acted.find) return findAction(ctx);
  if (!ctx.acted.suction) return { action: "apply clamp", allowed: false, why: "You can't see the vessel: suction the blood first" };
  if (!inHand(s, "hemostat")) return { action: "apply clamp (needs hemostat in hand)", allowed: false, why: "Ask the robot for the hemostat (clamp) first" };
  return {
    action: "apply clamp",
    allowed: true,
    latch: "clamp",
    run(w) {
      w.patient?.setClamped?.(true);
      ctx.mem.bleed = 0;
      return "Clamped. Bleeding controlled.";
    },
  };
}

function suctionAction(s, ctx) {
  if (!ctx.acted.find) return findAction(ctx);
  if (!inHand(s, "suction")) return { action: "suction the blood (needs suction in hand)", allowed: false, why: "Ask the robot for the suction first" };
  return {
    action: ctx.acted.suction ? "suction again" : "suction the blood",
    allowed: true,
    latch: "suction",
    run(w) {
      w.patient?.setSuctioned?.();
      ctx.mem.suctionedAt = ctx.t;
      return ctx.mem.bleed > 0 ? "Field clear. Now get the clamp and clamp the artery." : "Field clear.";
    },
  };
}

// ------------------------------------------------------------------ count
const RETAINED = "forceps";
const RETAINED_SLOT = 1; // shown to the player as "slot 2"

export const SCENARIOS = [
  {
    id: "bleed",
    title: "Bleed in Calot's triangle",
    blurb: "Cystic artery bleed. Find it, clear it and clamp it before the patient crashes.",
    brief: "The cystic artery is bleeding. Click the blood to find the bleed, get the suction and clear the blood, then get the clamp and clamp the artery. Drag to look, click to act, speak to the robot.",
    step: 3,
    setup: [],
    onGo: [],
    timeLimitSec: 150,
    goWorld(w, ctx) {
      ctx.mem.bleed = 1;
    },
    bleeding: (ctx) => {
      const b = ctx.mem.bleed ?? 0;
      return ctx.acted.suction ? Math.min(b, 0.15) : b; // one suction keeps the field clear
    },
    objectives: [
      {
        id: "find",
        kind: "act",
        label: "Find the bleed: click the blood",
        act: "find",
        hint: "Click the blood in the surgical field (lower left)",
      },
      {
        id: "getSuction",
        kind: "say",
        label: "Get the suction",
        hint: "Try: 'hand me the suction'",
        done: (s) => inHand(s, "suction"),
      },
      {
        id: "suction",
        kind: "act",
        label: "Suction the blood pool",
        act: "suction",
        after: ["find", "getSuction"],
        hint: "Click the blood pool in the field to suction it",
      },
      {
        id: "getClamp",
        kind: "say",
        label: "Get the hemostat (clamp)",
        hint: "Try: 'hand me the clamp'",
        done: (s) => inHand(s, "hemostat"),
      },
      {
        id: "clamp",
        kind: "act",
        label: "Clamp the bleeding artery",
        act: "clamp",
        after: ["suction", "getClamp"],
        hint: "Click the bleeding artery to clamp it",
      },
      {
        id: "ct",
        kind: "say",
        label: "Open the CT to find the vessel",
        bonus: true,
        hint: "Try: 'pull up the CT'",
        done: (s, ctx) => {
          const id = s?.viewer?.studyId;
          return id != null && (ctx?.isCT ? ctx.isCT(id) : id === "s1");
        },
      },
      {
        id: "vitals",
        kind: "look",
        label: "Check the vitals monitor",
        bonus: true,
        look: ["vitalsMonitor"],
        hint: "Look left at the anesthesia monitor",
      },
    ],
    targets: {
      bleed(s, ctx) {
        // the pool: suction first, then the clamp once the hemostat is in hand
        if (ctx.acted.clamp) return { name: "Cystic artery (clamped)" };
        if (ctx.acted.suction) return { name: "Bleeding vessel", ...clampAction(s, ctx) };
        return { name: "Blood pool", ...suctionAction(s, ctx) };
      },
      cysticArtery: (s, ctx) => (ctx.acted.clamp ? { name: "Cystic artery (clamped)" } : { name: "Cystic artery (bleeding)", ...clampAction(s, ctx) }),
    },
    // Severity rises with the bleed and recovers once it's clamped.
    vitals(t, progress, ctx) {
      const mem = ctx.mem;
      const dt = Math.max(0, t - (mem.lastT ?? 0));
      mem.lastT = t;
      const bleeding = (mem.bleed ?? 0) > 0;
      mem.sev = clamp01((mem.sev ?? 0.08) + dt * (bleeding ? BLEED_RATE * mem.bleed : -RECOVER_RATE));
      const k = mem.sev;
      return {
        hr: 82 + 66 * k,
        sys: 116 - 64 * k,
        dia: 74 - 36 * k,
        spo2: 98 - 9 * k,
        rhythm: k > 0.5 ? "tachy" : "sinus",
      };
    },
    failIf: (s, ctx) => ((ctx.mem.sev ?? 0) >= COLLAPSE ? "BP collapsed" : false),
    debrief: {
      win: (ctx) =>
        `Bleed controlled in ${(ctx.doneAt.clamp ?? 0).toFixed(1)}s. Find it, clear it, clamp it: your eyes and hands stay in the field while voice brings the instruments.`,
      fail: "A bleed punishes doing one thing at a time. Find the source, ask for suction and the clamp straight away (the arm moves while you work), and clamp as soon as you can see the vessel.",
    },
  },
  {
    id: "anatomy",
    title: "Check the CT, then clip",
    blurb: "Confirm the anatomy on the CT before you clip the cystic duct.",
    brief: "Before you clip, check the anatomy: pull up the CT and zoom in on the gallbladder. Then get the clamp and clip the cystic duct.",
    step: 4,
    setup: [],
    onGo: [],
    timeLimitSec: 90,
    objectives: [
      {
        id: "ct",
        kind: "say",
        label: "Pull up the CT",
        hint: "Try: 'pull up the CT from Tuesday'",
        done: (s, ctx) => isCTOpen(s, ctx),
      },
      {
        id: "zoom",
        kind: "say",
        label: "Zoom in on the gallbladder",
        hint: "Try: 'zoom into the upper left'",
        done: (s, ctx) => isCTOpen(s, ctx) && Number(s?.viewer?.zoom) > 1,
      },
      {
        id: "clamp",
        kind: "say",
        label: "Get the hemostat (clamp)",
        hint: "Try: 'hand me the clamp'",
        done: (s) => inHand(s, "hemostat"),
      },
      {
        id: "clip",
        kind: "act",
        label: "Clip the cystic duct",
        act: "clip",
        after: ["zoom", "clamp"],
        hint: "Click the cystic duct (the pale yellow tube) to clip it",
      },
      {
        id: "window",
        kind: "say",
        label: "Switch the CT to soft tissue",
        bonus: true,
        hint: "Try: 'soft tissue window'",
        done: (s, ctx) => isCTOpen(s, ctx) && s?.viewer?.window === "soft_tissue",
      },
    ],
    targets: {
      cysticDuct(s, ctx) {
        if (ctx.acted.clip) return { name: "Cystic duct (clipped)" };
        if (!ctx.done.zoom) return { name: "Cystic duct", action: "clip the duct", allowed: false, why: "Check the CT first: pull it up and zoom in" };
        if (!inHand(s, "hemostat")) return { name: "Cystic duct", action: "clip the duct (needs hemostat in hand)", allowed: false, why: "Ask the robot for the hemostat (clamp) first" };
        return {
          name: "Cystic duct",
          action: "clip the duct",
          allowed: true,
          latch: "clip",
          run(w) {
            w.patient?.setDuctClipped?.(true);
            return "Duct clipped.";
          },
        };
      },
    },
    vitals: () => ({ hr: 72, sys: 120, dia: 78, spo2: 99, rhythm: "sinus" }),
    debrief: {
      win: (ctx) =>
        `Duct clipped in ${(ctx.doneAt.clip ?? 0).toFixed(1)}s. You checked the scan and got the clamp without touching anything outside the field: one voice drives the imaging and the robot.`,
      fail: "Do both at once: ask for the CT and the clamp straight away. The arm brings the clamp while you zoom in on the scan.",
    },
  },
  {
    id: "count",
    title: "Count before closing",
    blurb: "You're about to close. Is everything accounted for?",
    brief: "You're about to close. Count the instruments. If one is missing, find it in the field, take it out, return it to the tray and count again.",
    step: 6,
    setup: [{ type: "robot.hand_instrument", args: { instrument: RETAINED } }],
    onGo: [],
    timeLimitSec: 90,
    // The server says the forceps is with the surgeon; visually it's left inside the patient.
    onStart(w, ctx) {
      const anchor = w.patient?.retainedAnchor;
      if (!anchor || !w.hooks?.holdInstrument?.(RETAINED, anchor)) return;
      ctx.mem.retainedHeld = true;
      w.interact?.setAlias?.({ ["instrument:" + RETAINED]: "retained" });
    },
    onTick(w, ctx) {
      const showTag = ctx.done.count && !ctx.acted.retrieve;
      const p = w.instruments?.slotPosition?.(RETAINED_SLOT);
      if (p) p.y += 0.07;
      w.interact?.setTag?.("emptySlot", showTag && p ? "Slot 2 empty" : null, p);
    },
    objectives: [
      {
        id: "count",
        kind: "say",
        label: "Run the instrument count",
        hint: "Try: 'count instruments'",
        done: (s, ctx) => logSince(s, ctx).some((e) => e.type === "robot.count_instruments"),
      },
      {
        id: "retrieve",
        kind: "act",
        label: "Find and retrieve the missing forceps",
        act: "retrieve",
        after: "count",
        hint: "The forceps is in the field, right of the gallbladder among the bowel loops. Click it to take it out",
      },
      {
        id: "return",
        kind: "say",
        label: "Return the forceps to the tray",
        hint: "Try: 'return the forceps'",
        done: (s, ctx) => Boolean(ctx.acted.retrieve) && at(s, RETAINED) === "tray",
      },
      {
        id: "xray",
        kind: "say",
        label: "Chest X-ray open: nothing retained",
        bonus: true,
        hint: "Try: 'pull up the chest x-ray'",
        done: (s) => s?.viewer?.studyId === "s2",
      },
      {
        id: "final",
        kind: "say",
        label: "Final count: all 7 on the tray",
        hint: "Try: 'count instruments' once everything is back",
        done: (s, ctx) => {
          if (!ctx.done.return) return false;
          if (ctx.mem.finalMark == null) ctx.mem.finalMark = maxLogId(s);
          return (Array.isArray(s?.log) ? s.log : []).some(
            (e) =>
              logNum(e) > ctx.mem.finalMark &&
              e.type === "robot.count_instruments" &&
              e.ok &&
              /^all \d+ instruments accounted for/i.test(e.message || "")
          );
        },
      },
    ],
    targets: {
      retained(s, ctx) {
        if (ctx.acted.retrieve) return null;
        if (!ctx.done.count) return { name: "Something metal in the field", action: "retrieve it", allowed: false, why: "Run the count first" };
        return {
          name: "Forceps (retained!)",
          action: "retrieve the forceps",
          allowed: true,
          latch: "retrieve",
          run(w) {
            w.interact?.setAlias?.(null);
            w.hooks?.releaseInstrument?.(RETAINED, { dur: 1.0, arc: 0.2 });
            ctx.mem.retainedHeld = false;
            return "Forceps out. Now return it to the tray.";
          },
        };
      },
    },
    vitals: () => ({ hr: 70, sys: 116, dia: 74, spo2: 98, rhythm: "sinus" }),
    debrief: {
      win: "Count, recover, count again. A retained instrument is a never event: the count told you one was missing, you found it in the field, and the final count proved the patient is clear.",
      fail: "Closing with an instrument inside is a never event. When the count is short, stop: find it in the field, take it out, return it, then count again.",
    },
  },
];

export function getScenario(id) {
  return SCENARIOS.find((s) => s.id === id) || null;
}
