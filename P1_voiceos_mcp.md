# Person 1: VoiceOS + MCP Integration

> **Spec update (AR glasses, stretch #2):** After `toggle_ar_overlay`, add `set_view` → `ar.set_view {view}`, `change_step` → `procedure.step {delta?, index?}`, `toggle_ar_panel` → `ar.toggle_panel {panel, visible}`. Descriptions are in SPEC.md section 5. No confirmation needed. Person 3's side already works from state, so these are pure wiring.

> **Spec update:** Add a `reset_all` tool (13 tools total; no confirmation needed is fine, but use a confirmation card if they work). Make the `count_instruments` description cover "count", "instrument count", "are we missing anything", "is everything back on the tray". Count is now the headline feature, so test it by voice early. See SPEC.md sections 0, 4.2 and 8.

**You own:** `mcp/` and everything inside VoiceOS (install, registration, tool descriptions, confirmation cards).
**You depend on:** Person 2's bridge server at `http://localhost:3000` (a stub is ready by 0:30; until then, return hardcoded text).
**Others depend on you for:** voice working end to end, and the list of phrases that work reliably for the demo.

Read SPEC.md sections 2, 4.1, 4.2 and 5 first.

---

## What you're building
A Node MCP server that VoiceOS launches over stdio. Each tool is a thin wrapper: POST to the bridge, return the bridge's `message` as text. **Your real job is making VoiceOS pick the right tool with the right arguments from natural speech.**

```
VoiceOS ──stdio──▶ mcp/index.js ──POST /api/command──▶ bridge server
```

## Tools (12 total, 4-hour scope)

| MCP tool | Bridge command `type` | Args |
|---|---|---|
| `hand_instrument` | `robot.hand_instrument` | `instrument`: enum |
| `return_instrument` | `robot.return_instrument` | `instrument`: enum |
| `count_instruments` | `robot.count_instruments` | none |
| `stop_robot` | `robot.stop` | none |
| `reset_robot` | `robot.reset` | none |
| `list_studies` | `imaging.list_studies` | none |
| `open_study` | `imaging.open_study` | `studyId?`, `modality?` (`CT`/`XR`), `bodyPart?`, `when?` (free text) |
| `change_slice` | `imaging.slice` | `delta?` int, `index?` int, `position?` (`first`/`middle`/`last`) |
| `zoom_image` | `imaging.zoom` | `action` (`in`/`out`/`set`), `level?` 1–8, `region?` (`center`, `upper_left`, `upper_right`, `lower_left`, `lower_right`, `left`, `right`, `top`, `bottom`) |
| `set_window` | `imaging.window` | `preset` (`default`, `lung`, `bone`, `soft_tissue`) |
| `reset_view` | `imaging.reset_view` | none |
| `close_study` | `imaging.close` | none |

**Stretch (only when Person 3 says the AR overlay works):** add `toggle_ar_overlay` → `ar.toggle_overlay`, arg `visible` (bool). Description: *"Show or hide the scan overlay floating over the patient in the operating room view. Use for 'show the overlay', 'project the scan onto the patient', 'hide the hologram'."*

Instrument enum: `scalpel`, `forceps`, `scissors`, `needle_driver`, `hemostat`, `retractor`, `suction`.

Every request body: `{ "type": "...", "args": {...}, "source": "voice" }`
Every response: `{ "ok": bool, "message": "spoken text", "state": {...} }`; return `isError: !ok`.

## Tasks

### 0:00–0:30: prove VoiceOS works (top priority, biggest unknown)
- [ ] Install VoiceOS on the **demo laptop** (Mac or Windows) and sign in.
- [ ] `npm install @modelcontextprotocol/sdk zod` in `mcp/`.
- [ ] Write a `ping` tool that returns `"VoiceOR online."`.
- [ ] Register it: **Settings → Integrations → Custom Integrations → Add**, launch command `node /ABSOLUTE/PATH/voiceor/mcp/index.js`.
- [ ] Say "ping VoiceOR" (or similar) and see the reply. **Tell the team on chat the moment this works, or if it's blocked at 0:30.**
- [ ] Spend ≤10 min on docs.voiceos.com (or ask VoiceOS staff) about **confirmation cards** for custom integrations: what manifest/annotation is needed.

### 0:30–1:15: all tools
- [ ] Write the shared `send(type, args)` helper with try/catch → `"The OR system isn't running."` on connection failure.
- [ ] Add all 12 tools with zod schemas.
- [ ] Test each against Person 2's stub server with real speech.
- [ ] Note: VoiceOS may need a restart or re-add after editing the server file; find out early.

### 1:15–1:45: descriptions + confirmations
- [ ] Rewrite every description as: *what it does* + *when to use it* + *2–3 example phrases* + *synonyms*. Example for `open_study`:
  > "Open a patient's medical image (CT scan or X-ray) in the viewer. Use for 'pull up the CT', 'show me the chest X-ray from today', 'bring up Tuesday's scan'. 'when' can be a day name, 'today', 'latest'. If unsure which study, call list_studies first."
- [ ] `zoom_image` description must explain `region` ("zoom into the top left" → `region: upper_left`, `action: in`).
- [ ] `change_slice` description: "next slice" = delta 1, "back five" = delta -5, "go to the middle" = position middle.
- [ ] Confirmation cards on `hand_instrument`, `return_instrument`, `reset_robot` **if achievable by 1:45; otherwise drop them**. `stop_robot` never asks for confirmation.

### 1:45: Checkpoint 2 (with Person 2)
- [ ] Voice → arm animates a handoff. Voice → CT opens and zooms.

### 1:45–2:45: tune
- [ ] Run every demo phrase from SPEC.md section 8 **five times each**. Log failures, fix descriptions.
- [ ] Try multi-step: "pull up the CT from Tuesday and zoom into the upper right". It should make two tool calls.
- [ ] Measure rough latency from speech to action; tell Person 5 for the pitch.
- [ ] Write `mcp/PHRASES.md`: phrases that work 5/5, phrases to avoid. Hand to Person 5.

### 2:45–4:00: freeze
- [ ] Only description tweaks. Be the voice operator in rehearsals and the backup video.

## Done when
- [ ] All 12 tools work by voice against the real server.
- [ ] Every demo-script phrase works reliably.
- [ ] `PHRASES.md` delivered.

## If you're stuck
- VoiceOS won't launch the server: run `node mcp/index.js` in a terminal and check for errors; use an absolute path to `node` (`which node`) in the launch command.
- Never `console.log` to stdout in the MCP server; it corrupts the stdio protocol. Use `console.error`.
- Blocked past 0:45: tell Person 2 immediately so the team leans on the text-box fallback.
