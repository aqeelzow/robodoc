# Person 2: Bridge Server, State + Integration Lead

> **Spec update (AR glasses, stretch #2):** Add `ar.view: "room"`, `ar.panels: {steps, scan, diagram}` (all `true`) and `procedure: {stepIndex: 0}` to state. Handlers for `ar.set_view`, `ar.toggle_panel`, `procedure.step` (read `shared/procedure.json`, clamp, reply with step title + caution). `reset_all` resets them. Parser phrases: "surgeon view", "room view", "next step", "previous step", "what step". See SPEC.md 4.2 and 4.3.

> **Spec update:** Add `system.reset_all` (instruments on tray, arm home, viewer closed, overlay hidden, log cleared). `count_instruments` must also say "All 7 instruments accounted for." when everything is on the tray. Parser should handle "count", "stop" and "reset all". Do not cut `count_instruments`. See SPEC.md sections 0, 4.2 and 8.

**You own:** `server/`, `shared/`, `scripts/demo.sh`, repo setup and merges to `main`.
**You depend on:** nobody. You're the hub.
**Others depend on you for:** a running stub by **0:30**, the state shape, and the fixture file everyone develops against.

Read SPEC.md sections 2, 3 and 4 in full.

---

## What you're building
A Node HTTP server that owns all app state. Everything (voice via MCP, manual via the web UI) sends the same commands; you apply them and push the new state to browsers over SSE.

## Endpoints
| Method | Path | Notes |
|---|---|---|
| POST | `/api/command` | `{type, args, source}` → `{ok, message, state}` |
| GET | `/api/state` | full state |
| GET | `/api/events` | SSE. Send `event: state` with full state on connect and on every change |
| POST | `/api/robot/complete` | `{taskId}` from the 3D scene when an animation ends |
| POST | `/api/text` | `{text}` → run parser → dispatch as command with `source: "manual"` |

Enable CORS (or rely on the Vite proxy). Port **3000**.

## State (4-hour scope)
Use SPEC.md 4.3 exactly, with **no `queue`** in `robot` and one hardcoded patient. Load studies from `web/public/studies/manifest.json` at startup.

## Tasks

### 0:00–0:15: repo
- [ ] Create the repo with the layout in SPEC.md section 3, npm workspaces (`mcp`, `server`, `web`). Push. Share the link.
- [ ] Commit `shared/fixtures/state.json` (a realistic full state with a CT open at slice 30, zoom 2, scalpel with the surgeon) so Persons 3, 4 and 5 can start rendering.
- [ ] Commit `shared/commands.js`: command type constants and the instrument enum + synonyms.

### 0:15–0:30: stub
- [ ] Server serving `GET /api/state` and `/api/events` from the fixture, and `POST /api/command` returning `{ok:true, message:"ok", state}`. **Announce it's up.**

### 0:30–1:00: real handlers
- [ ] State reducer + log (keep last 50 entries; each entry `{id, ts, source, type, args, ok, message}`).
- [ ] **Robot handlers:**
  - `hand_instrument`: reject if busy (`"Still handing the scalpel, ask again in a moment."`), reject if not on tray (`"The forceps are already with you."`). Else: instrument → `moving`, robot `busy`, `currentTask = {id, action:"hand", instrument, startedAt}`.
  - `return_instrument`: mirror image.
  - `/api/robot/complete`: if `taskId` matches, set final location (`surgeon` or `tray`), robot `idle`, `currentTask = null`.
  - **6-second timeout:** if no completion arrives, complete it yourself.
  - `stop`: cancel task, moving instrument goes back to its previous location, robot `stopped`. Any later hand/return or `reset` un-stops.
  - `reset`: all to tray, robot `idle`, pose `home`.
  - `count_instruments`: e.g. `"6 of 7 on the tray. The scalpel is with you."`
  - Synonyms: clamp → hemostat, needle holder → needle_driver, tweezers → forceps, knife/blade → scalpel.
- [ ] Wire SSE broadcast on every change.

### 1:00: Checkpoint 1 (you run it)
- [ ] Text box (Person 5) → server → both panels update. Get everyone in one place for 5 min.

### 1:00–1:45: imaging handlers
- [ ] `list_studies`: spoken summary, e.g. `"Two studies: CT abdomen from Tuesday, chest X-ray from today."`
- [ ] `open_study`: match by `studyId`, else score by `modality`, `bodyPart`, `when`. `when`: `today`, `yesterday`, weekday names (most recent past one), `latest`. Ambiguous → `ok:false` listing options. Opening resets slice to middle, zoom 1, pan 0, default window.
- [ ] `slice`: `delta`, `index`, or `position`; clamp; X-ray → `"X-rays only have one image."`
- [ ] `zoom`: `in` ×1.5, `out` ÷1.5, `set` level; clamp 1–8. `region` sets pan: `upper_left` = `{x:-0.5,y:-0.5}`, `center` = `{0,0}`, `right` = `{x:0.5,y:0}`, etc. (y negative = up). Zoom 1 forces pan to 0.
- [ ] `window`: preset must exist in the study's `windows`, else list available.
- [ ] `reset_view`, `close`.
- [ ] No study open → imaging commands reply `"No scan is open. Say 'pull up the CT' first."`
- [ ] Add `ar: { overlayVisible: false }` to state now (cheap). Handler `ar.toggle_overlay {visible}`: fails with `"Open a CT first."` unless a CT is open. Opening an X-ray or closing the study sets it back to `false`. Parser phrases: "show/hide (the) overlay", "hologram on/off".

### 1:45: Checkpoint 2 (with Person 1)
- [ ] Voice end to end works.

### 1:45–2:45: parser + demo script
- [ ] `server/parser.js`: keyword matching for the fallback box: "hand (me) X", "return X", "stop", "reset", "count", "open/pull up ct|x-ray", "next/previous slice", "slice N", "zoom in/out", "zoom (into) upper left", "lung/bone/soft tissue window", "reset view", "close". Unknown → `ok:false, "I didn't catch that."`
- [ ] `scripts/demo.sh`: curl the whole SPEC.md section 8 demo with `sleep`s in between.
- [ ] Merge everyone's branches; fix integration bugs.

### 2:45–4:00: freeze
- [ ] Bug fixes only. Make sure the demo laptop has everything installed and runs from a clean `npm install && npm run dev`.
- [ ] Add a root `npm run dev` that starts server + Vite together (e.g. `concurrently`).

## Done when
- [ ] `demo.sh` runs the full demo cleanly with the browser open.
- [ ] Every command in Person 1's tool list returns sensible spoken messages for both success and error cases.
- [ ] Clean clone → one command → working app.
