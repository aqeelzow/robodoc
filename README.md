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

VoiceOS does not call `robot.stop` until its model has finished the utterance, so "give me the scalpel" can still start, or keep going, after the surgeon has already said stop.

Two shortcuts run on this machine and do not wait for that:

- **Ctrl+Alt while the arm is moving.** That is the VoiceOS talk key. The arm drops the instrument back on its tray slot and returns home on the keypress. It does not finish the handoff.
- **The word "stop", heard locally.** Before the demo, click **Arm instant stop** and allow the microphone. The button turns red and says **Hearing stop**. A small on-device model (not VoiceOS, and not a cloud transcript) posts `POST /api/estop` as soon as it hears "stop". Use this when the arm has not started yet: the original "give me the scalpel" tool call is refused for the next 12 seconds, so the late answer cannot start the move. Reset clears that pause.

The RoboDoc tab has to be focused for Ctrl+Alt to reach the page. The on-screen STOP button and Esc do the same retract.

## Demo without voice

With the bridge running:

```bash
npm run demo
```

`scripts/demo.sh` curls the judging demo. If the 3D scene is closed, the bridge completes a handoff itself after 6 seconds.

## Contract

Command shapes, state, and the study manifest are in `SPEC.md` sections 2, 3, and 4. The arm does not queue: a hand or return while it is busy is rejected. `system.reset_all` puts instruments on the tray, sends the arm home, closes the viewer, hides the overlay, and clears the log.
