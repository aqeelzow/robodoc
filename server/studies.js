import { readFileSync } from "node:fs";
import { INSTRUMENTS } from "../shared/commands.js";

export const TIME_ZONE = "America/New_York";

const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export function loadManifest(filePath) {
  const manifest = JSON.parse(readFileSync(filePath, "utf8"));
  if (!Array.isArray(manifest.patients) || manifest.patients.length === 0) {
    throw new Error("manifest.json needs at least one patient");
  }
  if (!Array.isArray(manifest.studies)) {
    throw new Error("manifest.json needs a studies array");
  }
  return manifest;
}

export function createCleanState(manifest) {
  const patient = manifest.patients[0];
  const instruments = {};
  for (const [slot, id] of INSTRUMENTS.entries()) {
    instruments[id] = { location: "tray", slot };
  }
  return {
    patient: {
      id: patient.id,
      name: patient.name,
      age: patient.age,
      procedure: patient.procedure,
    },
    robot: {
      status: "idle",
      pose: "home",
      currentTask: null,
      queue: [],
    },
    instruments,
    viewer: {
      studyId: null,
      sliceIndex: 0,
      zoom: 1,
      pan: { x: 0, y: 0 },
      window: "default",
    },
    ar: { overlayVisible: false },
    log: [],
  };
}

export function calendarIso(date, timeZone = TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addDays(iso, days) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function weekdayOf(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

export function daysBetween(fromIso, toIso) {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

/** Most recent date on or before todayIso whose weekday matches. */
export function mostRecentWeekday(todayIso, weekdayName) {
  const target = WEEKDAYS.indexOf(weekdayName);
  if (target < 0) return null;
  const today = WEEKDAYS.indexOf(weekdayOf(todayIso));
  const delta = (today - target + 7) % 7;
  return addDays(todayIso, -delta);
}

export function describeWhen(studyDate, todayIso) {
  const delta = daysBetween(studyDate, todayIso);
  if (delta === 0) return "today";
  if (delta === 1) return "yesterday";
  if (delta > 1 && delta < 7) return weekdayOf(studyDate);
  const [year, month, day] = studyDate.split("-").map(Number);
  const formatted = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
  return formatted;
}

export function studyPhrase(study, todayIso) {
  const when = describeWhen(study.date, todayIso);
  const whenText = when === "today" || when === "yesterday" ? when : capitalizeWhen(when);
  if (study.modality === "XR") {
    return `${study.bodyPart} X-ray from ${whenText}`;
  }
  return `${study.modality} ${study.bodyPart} from ${whenText}`;
}

function capitalizeWhen(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function listStudiesMessage(studies, todayIso) {
  if (studies.length === 0) return "No studies on file.";
  const count = ["One", "Two", "Three", "Four", "Five", "Six"][studies.length - 1] ?? String(studies.length);
  const noun = studies.length === 1 ? "study" : "studies";
  const ordered = studies.slice().sort((a, b) => a.date.localeCompare(b.date));
  const phrases = ordered.map((study) => studyPhrase(study, todayIso));
  return `${count} ${noun}: ${phrases.join(", ")}.`;
}

export function resolveStudy(studies, args, todayIso) {
  const { studyId, modality, bodyPart, when, patientId } = args ?? {};
  let pool = studies.slice();
  if (patientId) {
    pool = pool.filter((study) => study.patientId === patientId);
    if (pool.length === 0) {
      return { ok: false, message: "No studies for that patient." };
    }
  }

  if (studyId) {
    const found = pool.find((study) => study.id === studyId);
    if (!found) return { ok: false, message: `I don't see a study called ${studyId}.` };
    return { ok: true, study: found };
  }

  if (modality) {
    const normalized = String(modality).trim().toUpperCase();
    const modalityCode = normalized === "XRAY" || normalized === "X-RAY" ? "XR" : normalized;
    pool = pool.filter((study) => study.modality === modalityCode);
  }

  if (bodyPart) {
    const part = String(bodyPart).trim().toLowerCase();
    pool = pool.filter((study) => {
      const body = study.bodyPart.toLowerCase();
      return body.includes(part) || part.includes(body);
    });
  }

  if (when) {
    const token = String(when).trim().toLowerCase();
    if (token === "latest" || token === "newest" || token === "last") {
      pool = pool.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 1);
    } else if (token === "today") {
      pool = pool.filter((study) => study.date === todayIso);
    } else if (token === "yesterday") {
      pool = pool.filter((study) => study.date === addDays(todayIso, -1));
    } else if (WEEKDAYS.includes(token)) {
      const target = mostRecentWeekday(todayIso, token);
      pool = pool.filter((study) => study.date === target);
    } else {
      return {
        ok: false,
        message: `I don't know when "${when}" is. Try today, yesterday, a weekday, or latest.`,
      };
    }
  }

  if (pool.length === 0) return { ok: false, message: "I couldn't find that study." };
  if (pool.length === 1) return { ok: true, study: pool[0] };

  const options = pool
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((study) => studyPhrase(study, todayIso));
  const listed = options.length === 2 ? `${options[0]}, or ${options[1]}` : `${options.slice(0, -1).join(", ")}, or ${options.at(-1)}`;
  return { ok: false, message: `Which one? ${listed}.` };
}

export function middleIndex(study) {
  return Math.floor((study.slices.length - 1) / 2);
}

export function findStudy(studies, studyId) {
  if (!studyId) return null;
  return studies.find((study) => study.id === studyId) ?? null;
}
