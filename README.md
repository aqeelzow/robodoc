# VoiceOR

A scrubbed-in surgeon can't touch a mouse. VoiceOR is a voice layer for the operating room: it hands instruments through a simulated scrub arm, opens CT and X-ray studies, and keeps an audit log of every command. VoiceOS talks to a local MCP server. That server and the on-screen controls both post to this bridge, which owns the state and pushes it to the browser over server-sent events.

This branch is Person 2's bridge: `server/`, `shared/`, and `scripts/demo.sh`.

## Run

```bash
npm install
npm test
npm run dev
```

The bridge listens on port 3000. Vite listens on port 5173 and proxies `/api` to the bridge. Open the Vite URL for the RoboDoc shell.

`shared/fixtures/state.json` is a mid-case snapshot (CT on slice 30, scalpel with the surgeon) for UI work before a command has been sent. The live server starts at the beginning of the case. Set `INITIAL_STATE=fixture` to boot from the snapshot instead.

Spoken slice numbers are 1-based. `viewer.sliceIndex` is 0-based. The abdomen CT is 36 real slices, so the middle is index 17, spoken as slice 18. The count panel should read locations off `instruments`. A busy arm rejects the next hand or return.

## Instant stop

Saying "stop" into VoiceOS does nothing. The arm keeps going.

**Ctrl+Alt while the arm is moving** retracts it. The instrument goes back on its tray slot and the arm returns home, then sits idle for the next request. The RoboDoc tab has to be focused for the page to see the key. The on-screen STOP button and Esc do the same retract. The text box still accepts "stop".

## Demo without voice

With the bridge running:

```bash
npm run demo
```

`scripts/demo.sh` curls the judging demo. If the 3D scene is closed, the bridge completes a handoff itself after 6 seconds.

## Contract

Command shapes, state, and the study manifest are in `SPEC.md` sections 2, 3, and 4. The arm does not queue: a hand or return while it is busy is rejected. `system.reset_all` puts instruments on the tray, sends the arm home, closes the viewer, hides the overlay, and clears the log.
