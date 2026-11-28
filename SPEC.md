# VoiceOR: Voice-Controlled Surgical Assistant (Hackathon Spec)

**Event:** VoiceOS hackathon, **4-hour build**
**Team:** 5 people

> **4-hour scope cuts (vs. the original 6-hour plan):** one patient only (no `select_patient`), two studies (CT stack + chest X-ray, no MRI), no `pan_image` tool (zoom `region` covers it), a small command queue only (max 3, added later; see 4.2), no Web Speech API fallback (text box + `demo.sh` only), synthetic phantom images only. The **only** stretch goal is the AR scan overlay (section 1, below), started after Checkpoint 2 passes. Confirmation cards have a hard cutoff at 1:45.
**One-liner:** A surgeon who is scrubbed in can't touch a mouse. VoiceOR lets them speak to a (simulated) robotic scrub assistant that hands over and **tracks every instrument**, and to an imaging assistant that pulls up and manipulates CT scans and X-rays, all hands-free through VoiceOS, with a full audit trail.

**The story we tell:** sterile surgeons can't touch anything, so today they shout to a nurse to scroll a scan or pass an instrument. The bigger problem underneath: an instrument left inside a patient is a "never event." VoiceOR tracks every instrument from tray to surgeon and back, and the log proves the count before closing.

---

## 0. Judging rubric (prelims: 100 points, top 4 per group advance, 12 finalists)

| Category | Points | What we do about it |
|---|---|---|
| Technical execution | 30 | Core flow must never break. Reset all between judges. Arm has a glide fallback (see Person 3) |
| Impact | 25 | Lead with sterility, land on the instrument count and audit log (retained instruments are a never event). One real, cited statistic on the slide (Person 5 looks it up) |
| Innovation | 20 | Say it out loud: "One voice layer drives imaging, the robot and the audit trail together, through standard MCP tools, so the same commands could run a real arm." Use the positioning table in section 1 |
| Design / UX | 15 | Real-looking radiology viewer, always-visible instrument count, obvious robot status |
| Pitch | 10 | One or two slides max. The demo is the pitch |

---

## 1. Goals and non-goals

### Goals (must demo)
1. **3D operating room** in the browser: a table, an instrument tray, and a robot arm that picks up an instrument and hands it to the surgeon's position on voice command.
2. **Imaging viewer** in the same web app: open a patient's CT, X-ray or MRI by voice, scroll slices, zoom, pan, change window presets and reset.
3. **VoiceOS integration** through a local MCP server: every action is a VoiceOS tool call, and robot actions go through a confirmation step.
4. **Instrument tracking (headline feature):** an always-visible count panel ("6 of 7 on tray, scalpel with surgeon") plus the `count_instruments` voice command.
5. **Live action log** showing every command, who issued it (voice or manual) and the result, which doubles as the audit trail.
6. **Hard STOP button:** a large red on-screen button that sends `robot.stop` directly, never through voice or AI.
7. **Reset all:** one button and one command that restores the whole demo (instruments, arm, viewer, overlay, log) so we can demo to judges back to back.
8. **Fallback controls** (text box plus buttons) so the demo still works if voice or VoiceOS fails.

### Non-goals
- No real hardware, real kinematics or computer vision. The arm animates between hardcoded poses.
- No real patient data. All patients are fictional and all images are synthetic or openly licensed.
- No DICOM parsing. Studies are stacks of PNG/JPG files.
- No auth or multi-user features.

### Stretch #1: AR scan overlay (start after Checkpoint 2, owner: Person 3)
Inspired by surgical AR headsets (Augmedics xvision, Medivis SurgicalAR) that overlay imaging onto the patient. In the 3D OR, show the **currently open CT slice as a semi-transparent, glowing plane floating over the patient's abdomen**, synced with the viewer: "next slice" moves the plane through the body and swaps its texture; zoom/window don't affect it. Toggled by voice ("show the overlay" / "hide the overlay") via a new command `ar.toggle_overlay` with arg `visible` (bool), state field `ar.overlayVisible` (default `false`). Hidden automatically when no CT is open or an X-ray is open. Cut it entirely if not working by 2:45.

### Stretch #2: AR glasses, surgeon's-eye view (owner: Person 3; voice commands: Persons 1 and 2)
The surgeon wears AR glasses. "Show me the surgeon's view" moves the 3D OR camera into the surgeon's eyes, and floating panels appear: the **current procedure step** with a checklist and caution, the **open CT slice**, a **labeled anatomy diagram** that highlights the structures for the step, and an **arrow to the instrument** the robot is bringing. "Next step" advances the procedure. Steps live in `shared/procedure.json` (7 steps of a lap chole, illustrative only). Everything is driven by state (`ar.view`, `ar.panels`, `procedure.stepIndex`), so it works from the UI even if the voice tools don't ship. Hard cutoff 2:45, same as stretch #1.

### Later ideas (not in this build, mention in the pitch as roadmap)
- Drive a real PACS or the open-source OHIF viewer over DICOMweb with the same MCP tools.
- Side-by-side compare of two studies; surgical safety checklist by voice; annotations.
- Real robot arm via serial; AR headset output.

### Where this sits among existing OR tools (for the pitch)
| Today | Limitation | VoiceOR |
|---|---|---|
| Ask an unscrubbed nurse to drive the PACS | Slow, interrupts staff, miscommunication | Surgeon asks directly |
| Gesture-control research systems (Kinect-style cameras) | Extra hardware, arm movements in the sterile field | No extra hardware |
| Integrated OR voice control (e.g. Stryker Connected OR) | Fixed command menus to memorize | Natural language through VoiceOS's agent |
| Navigation (Medtronic StealthStation, Brainlab) and AR headsets | Powerful but closed, expensive, specialty-specific | Thin voice layer: MCP tools can sit on top of any of these |

**Positioning line:** "VoiceOR is a natural-language voice layer for the software surgeons already use. Today it drives a viewer and a robot twin; tomorrow the same tools drive the hospital PACS, navigation and AR."

---

## 2. Architecture

```
┌───────────┐  speech   ┌──────────┐  MCP (stdio)  ┌──────────────┐  HTTP POST  ┌───────────────────────┐
│  Surgeon  │──────────▶│ VoiceOS  │──────────────▶│  MCP server  │────────────▶│   Bridge server       │
└───────────┘           │ (Mac/Win)│◀──────────────│  (mcp/)      │◀────────────│   (server/)           │
                        └──────────┘  tool result  └──────────────┘   JSON      │  - owns app state     │
                                                                                │  - command handlers   │
                                                                                │  - action log         │
                                                                                └──────────┬────────────┘
                                                                                SSE (state)│ ▲ POST (manual
                                                                                           ▼ │ commands, robot
                                                                                ┌────────────┴──────────┐  done)
                                                                                │  Web app (web/)       │
                                                                                │  ┌─────────┬────────┐ │
                                                                                │  │ 3D OR   │Imaging │ │
                                                                                │  │(three)  │viewer  │ │
                                                                                │  └─────────┴────────┘ │
                                                                                │  action log · fallback│
                                                                                └───────────────────────┘
```

**Key principle: the bridge server owns all state.** The MCP server and the web app's fallback controls both send the same commands to `POST /api/command`. The web app only renders state it receives over SSE. That keeps voice and manual control identical and makes every piece testable with `curl`.

### Tech choices
| Part | Choice | Why |
|---|---|---|
| MCP server | Node + `@modelcontextprotocol/sdk` + `zod`, stdio transport | Matches the VoiceOS guide; stdio is what VoiceOS launches |
| Bridge server | Node + Express (or plain `http`), SSE for push | SSE needs no extra library and one-way push is all we need |
| Web app | Vite + vanilla JS (or React if the frontend people prefer, decided at 0:00) | Fast dev server, `/api` proxy |
| 3D | three.js | Standard, lots of examples |
| Imaging | HTML `<canvas>` 2D with CSS-free transforms | Zoom/pan/window are just canvas math |

### Ports
- Bridge server: `http://localhost:3000`
- Vite dev server: `http://localhost:5173`, proxying `/api/*` to `:3000`

---

## 3. Repo layout

```
voiceor/
├── SPEC.md
├── package.json              # npm workspaces: mcp, server, web
├── shared/
│   ├── commands.js           # command type constants + arg validation (used by server + mcp)
│   └── fixtures/state.json   # sample full state for frontend dev before server exists
├── mcp/
│   └── index.js              # MCP server (Person 1)
├── server/
│   ├── index.js              # HTTP, SSE, routes (Person 2)
│   ├── state.js              # initial state + reducer
│   ├── handlers/robot.js
│   ├── handlers/imaging.js
│   └── parser.js             # plain-text command parser for fallback box
├── web/
│   ├── index.html
│   ├── src/main.js           # app shell, SSE client, layout (Person 5)
│   ├── src/or/               # 3D scene (Person 3)
│   ├── src/viewer/           # imaging viewer (Person 4)
│   └── public/studies/       # image stacks + manifest.json (Person 5)
└── scripts/
    └── demo.sh               # curl sequence that runs the whole demo without voice
```

---

## 4. Shared contracts (agree on these at 0:00, then don't change without telling everyone)

### 4.1 Command API

`POST /api/command`

```json
{ "type": "robot.hand_instrument", "args": { "instrument": "scalpel" }, "source": "voice" }
```
- `source` is `"voice"` (from MCP) or `"manual"` (from the web UI).

Response:
```json
{ "ok": true, "message": "Handing scalpel to surgeon.", "state": { ...full state... } }
```
Errors return `ok: false` with a human-readable `message` that VoiceOS can read back, for example `"Forceps are already with the surgeon."`. **Messages are spoken aloud, so keep them short and natural.**

Other endpoints:
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/state` | Full current state |
| GET | `/api/events` | SSE stream. Event `state` carries full state on every change; event `log` carries one new log entry |
| POST | `/api/robot/complete` | `{ "taskId": "t_12" }`, sent by the 3D scene when an animation finishes |
| POST | `/api/text` | `{ "text": "zoom in" }`, run the fallback parser then dispatch as a command |
| GET | `/studies/manifest.json` | Static study list served from `web/public` |

### 4.2 Commands (these map 1:1 to MCP tools)

**Robot**
| Command type | Args | Behavior |
|---|---|---|
| `robot.hand_instrument` | `instrument` (enum) | Instrument must be on the tray. Creates a task, robot goes `busy`, the scene animates tray → surgeon, then the instrument's location becomes `surgeon` |
| `robot.return_instrument` | `instrument` (enum) | Reverse: surgeon → tray |
| `robot.swap_instrument` | `give`, `take` (enums) | One motion: hands `give` (must be on the tray) to the surgeon, then takes `take` (must be with the surgeon, ≠ `give`) back to the tray. One task `{ action: "swap", instrument: give, take }`; `give` is `moving`, `take` stays `surgeon` until done. Replies "Handing suction and taking back the hemostat." → "Suction is with the surgeon. Hemostat is back on the tray." Stop mid-swap returns `give` to the tray, `take` stays with the surgeon; resume restarts the swap |
| `robot.count_instruments` | none | **Headline feature.** Returns e.g. "6 of 7 on the tray. Scalpel is with the surgeon." When all 7 are on the tray: "All 7 instruments accounted for." No animation |
| `robot.stop` | none | Cancels the current task immediately and freezes the arm. Always allowed, never needs confirmation. Also sent by the on-screen STOP button with `source: "manual"` |
| `robot.reset` | none | All instruments back to the tray, arm to home pose |

Instrument enum: `scalpel`, `forceps`, `scissors`, `needle_driver`, `hemostat`, `retractor`, `suction`.
The server also accepts common synonyms and maps them: "clamp" → `hemostat`, "needle holder" → `needle_driver`, "tweezers" → `forceps`.

If the robot is `busy`, new hand/return/swap commands are **queued** (`robot.queue`, max 3): "Queued: hand the clamp after the suction." Each is validated at enqueue time against the projected end state (after the current task and earlier queued jobs), so "suction then clamp" works but "scalpel twice" fails with "The scalpel is already on the way to you." When a task completes (scene or timeout) the next queued job starts as a new task; one that no longer fits is skipped and named in the log. A full queue replies "The queue is full. Ask again in a moment." **Stop clears the queue**, as do `robot.reset` and `system.reset_all`; resume only restarts the stopped task.

**Safety note on stop:** voice "stop" goes through VoiceOS's agent choosing a tool, which can take a second or more. Fine for a demo, not for a real robot. The on-screen STOP button bypasses voice entirely. In the pitch: "In a real operating room, stop would be a local hard keyword or pedal with no AI in the loop. Voice is for convenience, never for safety."

**Imaging**
| Command type | Args | Behavior |
|---|---|---|
| `imaging.list_studies` | `patientId?` | Returns spoken summary: "Three studies: chest CT from Tuesday, chest X-ray from today, head MRI from last month." |
| `imaging.open_study` | `studyId?`, `modality?` (`CT`/`XR`/`MRI`), `bodyPart?`, `when?` (free text like "tuesday", "latest") | Server resolves the best match. If ambiguous, returns `ok:false` with the options listed |
| `imaging.slice` | `delta?` (int), `index?` (int), `position?` (`first`/`middle`/`last`) | Clamp to the stack range. X-rays have one slice and reply accordingly |
| `imaging.zoom` | `action` (`in`/`out`/`set`), `level?` (number, 1–8), `region?` (`center`, `upper_left`, `upper_right`, `lower_left`, `lower_right`, `left`, `right`, `top`, `bottom`) | `in`/`out` multiply by 1.5. `region` sets the pan to that area |
| `imaging.pan` | `direction` (`left`/`right`/`up`/`down`), `amount?` (`small`/`large`, default small) | Small = 10% of view, large = 30% |
| `imaging.window` | `preset` (`default`, `lung`, `bone`, `soft_tissue`, `brain`) | Changes brightness/contrast (see 4.4) |
| `imaging.reset_view` | none | Zoom 1, pan 0, default window, keep slice |
| `imaging.close` | none | Viewer shows the study list again |

**AR (stretch)**
| Command type | Args | Behavior |
|---|---|---|
| `ar.toggle_overlay` | `visible` (bool) | Shows/hides the scan overlay in the 3D OR. Fails with "Open a CT first." if no CT is open |
| `ar.set_view` | `view` (`surgeon`/`room`) | Switches the 3D OR between the room camera and the surgeon's AR-glasses view. Replies "Surgeon's view." / "Room view." |
| `ar.toggle_panel` | `panel` (`steps`/`scan`/`diagram`), `visible` (bool) | Shows/hides one AR glasses panel. Always allowed (the scan panel shows "No study open" without a CT). Replies e.g. "Showing the anatomy diagram." |
| `procedure.step` | `delta?` (int), `index?` (int, 0-based) | Moves through `shared/procedure.json` steps, clamped. No args = read the current step. Replies "Step 4 of 7: dissect Calot's triangle. Do not clip until the critical view of safety is confirmed." (title + caution if any) |

**System**
| Command type | Args | Behavior |
|---|---|---|
| `system.reset_all` | none | Restores the full initial state: instruments on tray, arm home, viewer closed, overlay hidden, `ar.view` back to `room`, AR panels back to defaults, `procedure.stepIndex` 0, log cleared. Used between judges. Also a button in the UI |

*(`system.select_patient` is cut in the 4-hour build: one patient only.)*

### 4.3 State shape

```json
{
  "patient": { "id": "p1", "name": "Jordan Rivera", "age": 58, "procedure": "Laparoscopic cholecystectomy" },
  "robot": {
    "status": "idle",
    "pose": "home",
    "currentTask": null,
    "queue": []
  },
  "instruments": {
    "scalpel":       { "location": "tray", "slot": 0 },
    "forceps":       { "location": "tray", "slot": 1 },
    "scissors":      { "location": "tray", "slot": 2 },
    "needle_driver": { "location": "tray", "slot": 3 },
    "hemostat":      { "location": "tray", "slot": 4 },
    "retractor":     { "location": "tray", "slot": 5 },
    "suction":       { "location": "tray", "slot": 6 }
  },
  "viewer": {
    "studyId": null,
    "sliceIndex": 0,
    "zoom": 1,
    "pan": { "x": 0, "y": 0 },
    "window": "default"
  },
  "ar": {
    "overlayVisible": false,
    "view": "room",
    "panels": { "steps": true, "scan": true, "diagram": true }
  },
  "procedure": { "stepIndex": 0 },
  "log": [
    { "id": "l_1", "ts": 1764343200000, "source": "voice", "type": "robot.hand_instrument", "args": {"instrument":"scalpel"}, "ok": true, "message": "Handing scalpel to surgeon." }
  ]
}
```
- `robot.status`: `idle` | `busy` | `stopped`
- `robot.currentTask`: `{ "id": "t_12", "action": "hand" | "return" | "swap", "instrument": "scalpel", "take"?: "hemostat", "startedAt": 1764343200000 }` (`take` only on swaps; `instrument` is the one going to the surgeon)
- `robot.queue`: up to 3 waiting jobs, `[{ "action": "hand", "instrument": "hemostat" }, { "action": "swap", "instrument": "suction", "take": "hemostat" }]`
- `robot.stoppedTask` (only while stopped): `{ action, instrument, take? }`, what resume restarts
- `instrument.location`: `tray` | `moving` | `surgeon`
- `pan` is in normalized units: -1 to 1 is the full image width/height, 0 is centered.
- `log` keeps the last 50 entries.
- `ar.view`: `room` | `surgeon`. `procedure.stepIndex` indexes `shared/procedure.json` `steps` (the server reads the same file for spoken replies; the client imports it for display).
- The instrument count panel is derived from `instruments` on the client; no extra state needed.

**Robot task lifecycle:** command arrives → server sets the instrument to `moving`, robot to `busy`, broadcasts → scene sees a new `currentTask.id`, plays the animation (~3s), POSTs `/api/robot/complete` → server sets the final location, takes the next item from the queue, broadcasts. **If no web client confirms within 6s (10s for a swap), the server completes the task itself** and starts the next queued job, so the MCP side never hangs when the browser is closed.

### 4.4 Studies manifest (`web/public/studies/manifest.json`)

```json
{
  "patients": [
    { "id": "p1", "name": "Jordan Rivera", "age": 58, "procedure": "Laparoscopic cholecystectomy" }
  ],
  "studies": [
    {
      "id": "s1",
      "patientId": "p1",
      "modality": "CT",
      "bodyPart": "abdomen",
      "description": "CT abdomen with contrast",
      "date": "2026-11-24",
      "slices": ["s1/000.png", "s1/001.png", "..."],
      "windows": { "default": [0, 255], "soft_tissue": [40, 200], "bone": [120, 255], "lung": [0, 90] }
    },
    {
      "id": "s2", "patientId": "p1", "modality": "XR", "bodyPart": "chest",
      "description": "Chest X-ray PA", "date": "2026-11-28",
      "slices": ["s2/000.png"],
      "windows": { "default": [0, 255] }
    }
  ]
}
```
- Window values are `[low, high]` on 8-bit pixel intensity. The viewer maps `low → black`, `high → white` (a simple contrast stretch; true Hounsfield windowing isn't needed for the demo).
- Dates are relative to the demo date so "Tuesday" and "today" resolve correctly. The server resolves `when` against today's date.

### 4.5 Image sources
In priority order:
1. **Synthetic phantoms** generated by a script (ellipses for body, organs, spine, ribs; varying per slice). Ready within the first hour so nobody is blocked.
2. **Openly licensed images** (e.g. Wikimedia Commons CC-BY/CC0 radiographs, public research datasets that allow redistribution). Record the source and license of every file in `web/public/studies/CREDITS.md`.

No real identifiable patient data, ever.

---

## 5. MCP tools (what VoiceOS sees)

One tool per command in 4.2, named with underscores:
`hand_instrument`, `return_instrument`, `swap_instruments`, `count_instruments`, `stop_robot`, `reset_robot`, `list_studies`, `open_study`, `change_slice`, `zoom_image`, `set_window`, `reset_view`, `close_study`, `reset_all` (13 tools in the 4-hour build), plus `toggle_ar_overlay` only if the AR stretch goal ships, and `set_view`, `toggle_ar_panel`, `change_step` for the AR glasses stretch (17 tools max).
- AR glasses descriptions: `set_view`: *"Switch the operating room view to what the surgeon sees through their AR glasses, or back to the room. Use for 'show me the surgeon's view', 'put on the glasses', 'what does the surgeon see', 'back to the room view'."* `change_step`: *"Move through the surgical procedure steps, or say the current step. Use for 'next step', 'go back a step', 'go to step four', 'what step are we on', 'what's next'."* `toggle_ar_panel`: *"Show or hide a panel in the surgeon's AR glasses: steps (checklist), scan (CT), diagram (anatomy). Use for 'show the anatomy diagram', 'hide the checklist', 'put the scan in my glasses'."*

Rules:
- **Descriptions matter most.** VoiceOS's agent picks tools from them. Each description says when to use it and gives example phrases, e.g. `open_study`: *"Open a patient's medical image (CT, X-ray, MRI). Use when the surgeon says things like 'pull up the CT', 'show me the chest X-ray from today', 'bring up last week's scan'. If unsure which study, call list_studies first."*
- `swap_instruments` (`give`, `take`) → `robot.swap_instrument`: *"Hand the surgeon one instrument and take another back in ONE motion. Use for 'hand me the suction and take the hemostat', 'swap the clamp for the scissors', 'trade you the forceps for the suction', 'here, take this hemostat, give me the suction'."* `hand_instrument`/`return_instrument` say that several instruments in one breath means calling them back to back (the robot queues), and that give-and-take in one breath prefers `swap_instruments`.
- `count_instruments` description should cover "count", "instrument count", "are we missing anything", "is everything back on the tray".
- Each tool handler is ~5 lines: POST to `/api/command`, return `message` as the text result. Return `isError: true` when `ok` is false.
- If the bridge server isn't running, return "The OR system isn't running." instead of throwing.
- **Confirmation:** `hand_instrument`, `return_instrument`, `swap_instruments` (binds both `give` and `take`), `reset_robot` and `reset_all` should use VoiceOS's confirmation card if the manifest supports it (check docs.voiceos.com; the build guide doesn't document the manifest format). `stop_robot` must **never** require confirmation. If confirmation cards can't be made to work by 2:30, skip them and mention the design in the pitch.
- Register in VoiceOS: **Settings → Integrations → Custom Integrations → Add**, launch command `node /absolute/path/to/voiceor/mcp/index.js`.

---

## 6. Work split (5 people)

Everyone works against the contracts in section 4. Frontend people start from `shared/fixtures/state.json` and a fake event source, so nobody waits for the server.

### Person 1 — VoiceOS + MCP integration
- Install VoiceOS, confirm a hello-world MCP tool fires by voice **within the first 45 minutes** (biggest unknown, do it first).
- Write `mcp/index.js` with all 13 tools and zod schemas.
- Tune tool descriptions by actually speaking to it: "hand me the clamp", "zoom into the top left", "go back five slices", "show the X-ray from today", "count instruments".
- Research and implement confirmation cards for robot tools.
- Own the list of phrases that work reliably, for the demo script.
- **Done when:** every command in 4.2 works by voice against the real server.

### Person 2 — Bridge server, state, integration lead
- `server/`: routes, SSE, state reducer, all command handlers, robot task lifecycle and timeout, busy rejection, synonym mapping, `when` date resolution for studies, `system.reset_all`.
- `server/parser.js`: simple keyword parser for the fallback text box ("zoom in", "next slice", "hand scalpel", "count", "stop", "reset all").
- `scripts/demo.sh`: curl the full demo end to end.
- Ship a stub server returning fixture state **by 0:45** so others can integrate early.
- Own merges to `main` and the integration checkpoints in section 7.
- **Done when:** `demo.sh` runs cleanly and SSE pushes every change.

### Person 3 — 3D operating room (three.js)
- Scene: floor, walls, OR table with a simple patient shape under drapes, instrument tray with 7 slots, surgeon position marker (or a simple figure), overhead light, decent lighting/shadows.
- Instruments: simple distinct low-poly shapes plus floating labels, so viewers can tell them apart.
- Robot arm: base + 2–3 jointed segments + gripper, built from primitives. Animate between named poses (`home`, `above_slot_N`, `grip_slot_N`, `handoff`) with tweening, and carry the instrument along.
- React to `currentTask` changes, POST `/api/robot/complete` at the end; on `stopped`, freeze instantly with a red status glow.
- Camera: fixed nice angle plus orbit controls; optional smooth camera move toward the tray during a handoff.
- **Fallback rule:** if the arm isn't animating a handoff by Checkpoint 2, switch to the instrument gliding from tray to surgeon on its own (no arm). Judges score whether it works, not the joints.
- **Stretch after Checkpoint 2:** AR scan overlay (section 1).
- **Done when:** the scene correctly animates hand, return, stop and reset driven only by state.

### Person 4 — Imaging viewer
- `web/src/viewer/`: canvas renderer that draws the current slice with zoom, pan and window from `state.viewer`. Smooth (animated) transitions on zoom/pan so voice changes are visible.
- Preload all slices of the open study for instant scrolling.
- Overlay HUD: patient name, study description, date, `slice 42/120`, zoom level, window preset name, styled like real PACS viewers surgeons already know (dark UI, four-corner overlays, `W/L` labels).
- Study list view when no study is open.
- Manual controls: mouse wheel = slice, drag = pan, buttons for zoom/window/reset. These send commands to the server, not local state changes.
- **Done when:** every imaging command visibly works and looks like a real radiology viewer.

### Person 5 — App shell, data, demo and pitch
- `web/src/main.js`: page layout (3D OR left ~55%, viewer right ~45%, log strip + command box at bottom), SSE client that fans state out to the scene and viewer, a "listening/last command" banner, dark clinical theme.
- **Instrument count panel**, always visible: "6 of 7 on tray · scalpel with surgeon", turns green with "All 7 accounted for".
- **Big red STOP button** (posts `robot.stop` directly) and a **Reset all** button (posts `system.reset_all`).
- Fallback: text command box (posts to `/api/text`). No Web Speech API fallback (cut).
- Studies: write the phantom-generation script (Python/PIL or Node canvas) for one CT stack (~60 slices) and one chest X-ray (MRI cut). Write the manifest and `CREDITS.md`.
- Demo script, pitch slides (problem → **never-event statistic, cited** → **existing OR tools landscape** → demo → architecture → safety/audit log → future: real arm, PACS/OHIF, AR via same tools), and a **recorded backup video by 3:15**.
- From Checkpoint 2: speak the demo lines while Person 1 tunes tool descriptions.
- **Done when:** the app is presentable and the demo can run three ways (voice, text box, `demo.sh`).

---

## 7. Timeline and checkpoints

| Time | Milestone |
|---|---|
| **0:00–0:15** | Whole team: read this spec, confirm contracts, set up repo. **Use vanilla JS** (no time to debate) |
| **0:30** | P1: VoiceOS calls a hello-world tool. P2: stub server serving fixture state + SSE. P5: layout skeleton + phantom CT stack |
| **1:00 — Checkpoint 1** | Text box → server → state change visible in both panels (even if crude) |
| **1:45 — Checkpoint 2** | Voice → MCP → server → arm animates a handoff; voice opens a CT and zooms. Confirmation cards working or dropped |
| **2:45 — Feature freeze** | Bug fixes, polish, phrase tuning only |
| **3:15** | Backup video recorded. Full 2-minute prelim demo rehearsed twice, pressing Reset all between runs |
| **3:30–4:00** | Final rehearsal, submission, pitch |

If a checkpoint slips by more than 15 minutes, cut in this order: AR overlay → confirmation cards → arm (use the glide fallback) → window presets → X-ray study. **Never cut `count_instruments`, the count panel, STOP or Reset all:** they're cheap and they carry the Impact score.

---

## 8. Demo script

### Prelim version (~2 minutes, the one we rehearse)
1. **Problem (15s):** "Scrubbed-in surgeons can't touch anything non-sterile. Today they shout to a nurse to scroll a scan or pass an instrument. And an instrument left inside a patient is a never event." (statistic on the slide)
2. "Pull up Jordan's CT from Tuesday." → "Go to the middle." → "Zoom into the upper right." → "Switch to soft tissue window."
3. *(if the AR overlay made it)* "Show the overlay." → "Go forward ten slices." → plane moves through the body in sync with the viewer.
4. "Hand me the scalpel." → confirmation card → confirm → arm hands it over. Count panel updates.
5. "Stop!" → arm freezes. Point at the red STOP button: "In a real OR, stop never goes through AI." Then "Reset."
6. **"Count instruments."** → "6 of 7 on the tray. Scalpel is with the surgeon." Point at the audit log: every command recorded with time, source and result.
7. **Close (15s):** "VoiceOR is a natural-language voice layer for the software surgeons already use. The robot here is a digital twin; the same MCP tools can drive a real arm over serial, and a real PACS or OHIF viewer over DICOMweb."
8. Press **Reset all** before the next judge.

### Finals extras (only if time allows)
- "Hand me the forceps." *(while busy)* → "Still handing the scalpel, ask again in a moment."
- "Show me today's chest X-ray." → X-ray opens.
- "Return the scalpel." → "Count instruments." → "All 7 instruments accounted for."

### Judge questions to prep
| Question | Answer |
|---|---|
| Doesn't voice control in the OR already exist? | Yes, as fixed command menus or separate tools (see the positioning table). We put imaging, instrument handling and the count/audit trail behind one natural-language layer on standard MCP tools |
| Is voice stop safe? | No, and we say so. Voice is for convenience; stop is a button here and would be a local hard keyword or pedal in a real OR |
| What if it mishears an instrument? | Confirmation card before any robot motion, synonym mapping, and the log shows exactly what was understood |
| Why VoiceOS? | It turns natural speech into the right tool call with arguments and speaks results back, and confirmation cards give a safety step for free |

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| VoiceOS setup or MCP registration is harder than expected | P1 starts there at minute 0; text box + `demo.sh` keep everyone else unblocked |
| VoiceOS picks the wrong tool | Specific tool descriptions with example phrases; test with the exact demo phrases |
| three.js arm eats the whole day | Hardcoded poses + tweening only; no inverse kinematics; glide fallback if not working by Checkpoint 2 |
| Voice "stop" is too slow | On-screen STOP button bypasses voice; say it in the pitch |
| Demoing to several judges in a row | Reset all button and command; rehearse using it |
| Loud demo room | Headset mic, tested at the venue |
| Venue wifi drops (CDN, VoiceOS cloud) | Install all npm packages early; no CDN imports; backup video |
| Image licensing | Phantoms first; credits file for anything external |
| Merge conflicts | Each person owns their folder; only P2 edits `shared/` after 0:20 |

---

## 10. Open questions to resolve at 0:00
- Vanilla JS or React for `web/`?
- Does VoiceOS on our laptops support confirmation cards for custom MCP integrations, and what manifest format do they need? (P1 checks docs.voiceos.com.)
- Which laptop runs the demo (must be Mac or Windows for VoiceOS)?
- Team name and final product name (placeholder: **VoiceOR**).
- The never-event statistic for the slide (Person 5 finds and cites a real source).
