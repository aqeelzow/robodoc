import { createCleanState } from "../studies.js";

export function handleResetAll(manifest) {
  return {
    ok: true,
    message: "Reset. Ready for the next case.",
    state: createCleanState(manifest),
    replace: true,
    clearTask: true,
  };
}
