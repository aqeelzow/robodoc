import {
  COMMAND,
  NO_STUDY_MESSAGE,
  ZOOM_REGIONS,
  resolvePreset,
  resolveRegion,
} from "../../shared/commands.js";
import { findStudy, listStudiesMessage, middleIndex, resolveStudy, studyPhrase } from "../studies.js";

const PRETTY_PRESET = {
  default: "Default",
  lung: "Lung",
  bone: "Bone",
  soft_tissue: "Soft tissue",
  brain: "Brain",
};

const PRETTY_REGION = {
  center: "center",
  upper_left: "upper left",
  upper_right: "upper right",
  lower_left: "lower left",
  lower_right: "lower right",
  left: "left",
  right: "right",
  top: "top",
  bottom: "bottom",
};

function fail(state, message) {
  return { ok: false, message, state };
}

function tidy(value) {
  return Math.round(value * 10_000) / 10_000;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function needsStudy(type) {
  return type !== COMMAND.LIST_STUDIES && type !== COMMAND.OPEN_STUDY;
}

function sliceLabel(index, count) {
  return `Slice ${index + 1} of ${count}.`;
}

function prettyPreset(preset) {
  return PRETTY_PRESET[preset] ?? preset.replaceAll("_", " ");
}

function listWindows(windows) {
  const names = Object.keys(windows).map((preset) => prettyPreset(preset).toLowerCase());
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names.at(-1)}`;
}

function listStudies(state, args, ctx) {
  let studies = ctx.studies;
  if (args?.patientId) {
    studies = studies.filter((study) => study.patientId === args.patientId);
  }
  return { ok: true, message: listStudiesMessage(studies, ctx.todayIso), state };
}

function openStudy(state, args, ctx) {
  const resolved = resolveStudy(ctx.studies, args, ctx.todayIso);
  if (!resolved.ok) return fail(state, resolved.message);
  const study = resolved.study;
  const next = structuredClone(state);
  next.viewer = {
    studyId: study.id,
    sliceIndex: middleIndex(study),
    zoom: 1,
    pan: { x: 0, y: 0 },
    window: "default",
  };
  if (study.modality !== "CT") next.ar.overlayVisible = false;
  return { ok: true, message: `Opening the ${studyPhrase(study, ctx.todayIso)}.`, state: next };
}

function changeSlice(state, args, ctx) {
  const study = findStudy(ctx.studies, state.viewer.studyId);
  if (!study) return fail(state, NO_STUDY_MESSAGE);
  if (study.slices.length <= 1) return fail(state, "X-rays only have one image.");

  const count = study.slices.length;
  const current = state.viewer.sliceIndex;
  let index = current;
  const position = args?.position ? String(args.position).toLowerCase() : null;

  if (position) {
    if (position === "first") index = 0;
    else if (position === "last") index = count - 1;
    else if (position === "middle") index = middleIndex(study);
    else return fail(state, "Say first, middle, or last.");
  } else if (args?.index != null && args.index !== "") {
    const requested = Number(args.index);
    if (!Number.isFinite(requested)) return fail(state, "Tell me which slice.");
    index = clamp(Math.trunc(requested), 0, count - 1);
  } else if (args?.delta != null && args.delta !== "") {
    const delta = Number(args.delta);
    if (!Number.isFinite(delta)) return fail(state, "Tell me how many slices.");
    index = clamp(current + Math.trunc(delta), 0, count - 1);
  } else {
    return fail(state, "Say next, previous, a slice number, or middle.");
  }

  if (index === current && args?.delta != null && Number(args.delta) !== 0) {
    const message = Number(args.delta) > 0 ? "Already on the last slice." : "Already on the first slice.";
    return fail(state, message);
  }

  const next = structuredClone(state);
  next.viewer.sliceIndex = index;
  return { ok: true, message: sliceLabel(index, count), state: next };
}

function zoom(state, args, ctx) {
  const study = findStudy(ctx.studies, state.viewer.studyId);
  if (!study) return fail(state, NO_STUDY_MESSAGE);

  const action = args?.action ? String(args.action).toLowerCase() : args?.region ? "in" : null;
  if (!action || !["in", "out", "set"].includes(action)) {
    return fail(state, "Say zoom in, zoom out, or a level from 1 to 8.");
  }

  let level = state.viewer.zoom;
  if (action === "in") level *= 1.5;
  else if (action === "out") level /= 1.5;
  else {
    if (args.level == null || args.level === "") return fail(state, "Tell me a zoom level from 1 to 8.");
    level = Number(args.level);
    if (!Number.isFinite(level)) return fail(state, "Tell me a zoom level from 1 to 8.");
  }
  level = tidy(clamp(level, 1, 8));

  let pan = { ...state.viewer.pan };
  let regionName = null;
  if (args.region != null && args.region !== "") {
    const region = resolveRegion(args.region);
    if (!region) return fail(state, "I can look at the center, a corner, or an edge.");
    pan = { ...ZOOM_REGIONS[region] };
    regionName = PRETTY_REGION[region];
  }
  if (level === 1) pan = { x: 0, y: 0 };

  const next = structuredClone(state);
  next.viewer.zoom = level;
  next.viewer.pan = pan;

  let message = "Zoomed in.";
  if (action === "out") message = "Zoomed out.";
  if (action === "set") message = `Zoom set to ${level}.`;
  if (regionName && level !== 1 && action === "in") message = `Zoomed into the ${regionName}.`;
  else if (regionName && level !== 1 && action === "set") message = `Zoom set to ${level}, looking at the ${regionName}.`;
  else if (regionName && level === 1) message = "Zoomed out.";
  return { ok: true, message, state: next };
}

function pan(state, args, ctx) {
  const study = findStudy(ctx.studies, state.viewer.studyId);
  if (!study) return fail(state, NO_STUDY_MESSAGE);
  if (state.viewer.zoom === 1) return fail(state, "Zoom in before panning.");

  const direction = args?.direction ? String(args.direction).toLowerCase() : "";
  const step = String(args?.amount ?? "small").toLowerCase() === "large" ? 0.3 : 0.1;
  const delta = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] }[direction];
  if (!delta) return fail(state, "Say pan left, right, up, or down.");

  const next = structuredClone(state);
  next.viewer.pan = {
    x: tidy(clamp(state.viewer.pan.x + delta[0], -1, 1)),
    y: tidy(clamp(state.viewer.pan.y + delta[1], -1, 1)),
  };
  return { ok: true, message: `Panned ${direction}.`, state: next };
}

function setWindow(state, args, ctx) {
  const study = findStudy(ctx.studies, state.viewer.studyId);
  if (!study) return fail(state, NO_STUDY_MESSAGE);
  const preset = resolvePreset(args?.preset);
  if (!preset) return fail(state, "Say lung, bone, soft tissue, brain, or default.");
  if (!Object.prototype.hasOwnProperty.call(study.windows, preset)) {
    return fail(state, `This study doesn't have a ${prettyPreset(preset).toLowerCase()} window. It has ${listWindows(study.windows)}.`);
  }
  const next = structuredClone(state);
  next.viewer.window = preset;
  return { ok: true, message: `${prettyPreset(preset)} window.`, state: next };
}

function resetView(state, ctx) {
  const study = findStudy(ctx.studies, state.viewer.studyId);
  if (!study) return fail(state, NO_STUDY_MESSAGE);
  const next = structuredClone(state);
  next.viewer.zoom = 1;
  next.viewer.pan = { x: 0, y: 0 };
  next.viewer.window = "default";
  return { ok: true, message: "View reset.", state: next };
}

function closeStudy(state) {
  if (!state.viewer.studyId) return fail(state, NO_STUDY_MESSAGE);
  const next = structuredClone(state);
  next.viewer = {
    studyId: null,
    sliceIndex: 0,
    zoom: 1,
    pan: { x: 0, y: 0 },
    window: "default",
  };
  next.ar.overlayVisible = false;
  return { ok: true, message: "Study closed.", state: next };
}

export function handleImaging(state, type, args, ctx) {
  if (needsStudy(type) && !state.viewer.studyId && type !== COMMAND.CLOSE) {
    return fail(state, NO_STUDY_MESSAGE);
  }
  switch (type) {
    case COMMAND.LIST_STUDIES:
      return listStudies(state, args, ctx);
    case COMMAND.OPEN_STUDY:
      return openStudy(state, args, ctx);
    case COMMAND.SLICE:
      return changeSlice(state, args, ctx);
    case COMMAND.ZOOM:
      return zoom(state, args, ctx);
    case COMMAND.PAN:
      return pan(state, args, ctx);
    case COMMAND.WINDOW:
      return setWindow(state, args, ctx);
    case COMMAND.RESET_VIEW:
      return resetView(state, ctx);
    case COMMAND.CLOSE:
      return closeStudy(state);
    default:
      return fail(state, "I don't know that command.");
  }
}

export function handleOverlay(state, args, ctx) {
  const visible = asBool(args?.visible);
  if (visible == null) return fail(state, "Say whether the overlay should be on or off.");
  if (visible) {
    const study = findStudy(ctx.studies, state.viewer.studyId);
    if (!study || study.modality !== "CT") return fail(state, "Open a CT first.");
  }
  const next = structuredClone(state);
  next.ar.overlayVisible = visible;
  return { ok: true, message: visible ? "Overlay on." : "Overlay off.", state: next };
}

function asBool(value) {
  if (typeof value === "boolean") return value;
  if (value === "true" || value === 1) return true;
  if (value === "false" || value === 0) return false;
  return null;
}
