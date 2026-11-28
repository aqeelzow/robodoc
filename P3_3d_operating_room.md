# Person 3: 3D Operating Room (three.js)

> **Spec update (AR glasses, stretch #2):** Surgeon's-eye view with AR panels (steps, scan, anatomy diagram, instrument arrow), driven by `ar.view`, `ar.panels` and `procedure.stepIndex`. See SPEC.md section 1 and 4.2.

> **Spec update:** Fallback rule: if the arm isn't animating a handoff by Checkpoint 2, switch to the instrument gliding from tray to surgeon on its own (no arm). `system.reset_all` must return the scene to its start pose and hide the overlay. See SPEC.md sections 0, 4.2 and 8.

**You own:** `web/src/or/`.
**You depend on:** state from SSE (use `shared/fixtures/state.json` until Person 2's stub is up at 0:30). Person 5 owns the page layout and passes you state.
**Others depend on you for:** the visual centerpiece of the demo.

Read SPEC.md sections 4.1 and 4.3.

---

## Your interface (agree with Person 5 at 0:00)
```js
// web/src/or/index.js
export function createOR(containerEl, manifest)  // build scene, start render loop; manifest needed for the AR overlay
// returns:
{ update(state) }                                  // called on every SSE state event
```
When an animation finishes, you call:
```js
fetch("/api/robot/complete", { method: "POST", headers: {"Content-Type":"application/json"},
  body: JSON.stringify({ taskId }) })
```

## What triggers what
| State change | Your reaction |
|---|---|
| `robot.currentTask.id` is new, `action: "hand"` | Animate: home → above slot → grip → lift → handoff point. Instrument travels with gripper. Then POST complete |
| `action: "return"` | Reverse: handoff → above slot → place → home. POST complete |
| `robot.status === "stopped"` | Freeze the arm **instantly** where it is; red glow/light on the base |
| `robot.status` back to `idle` with no task (e.g. after reset) | Snap/tween arm home; place every instrument per `instruments[*].location` |
| `instruments[x].location` | `tray` → in slot `x.slot`; `surgeon` → resting at the handoff point/surgeon's side |
| `ar.overlayVisible`, `viewer.studyId`, `viewer.sliceIndex` | Stretch only: AR scan overlay (see below) |

Keep the animation ~3 seconds total. The server auto-completes after 6s, so don't go longer.

## Tasks

### 0:00–0:30: scene basics
- [ ] `npm install three` in `web/`. Scene, camera, renderer, resize handling, `OrbitControls`.
- [ ] Floor, two back walls, OR table (box) with a draped patient shape (capsule/box under a blue-green plane), overhead surgical light (disc + spotlight with shadows).
- [ ] Clinical color palette: soft greens/blues, cool white light.

### 0:30–1:00: tray + instruments
- [ ] Instrument tray (thin metal box) with 7 slots in a row.
- [ ] 7 instruments from primitives, **visually distinct**: scalpel (thin blade + handle), forceps (two thin bars in a V), scissors (two crossed bars + rings), needle driver, hemostat (with ring handles), retractor (L-shape), suction (long tube). Silver metal material.
- [ ] Floating text label above each (CSS2DRenderer or sprite).
- [ ] Surgeon position: a simple figure (capsule body + sphere head) in scrubs color at the table side; a glowing handoff marker near their hand.
- [ ] `update(state)` places instruments by location. **Checkpoint 1 at 1:00: changing the fixture moves instruments.**

### 1:00–1:45: robot arm + animation
- [ ] Arm from primitives as a hierarchy: base (cylinder) → shoulder joint → upper arm → elbow joint → forearm → wrist → gripper (two fingers). Use `Group`s so rotating a joint moves everything after it.
- [ ] **No inverse kinematics.** Define poses as joint-angle sets: `home`, `above_slot_0..6`, `grip_slot_0..6`, `handoff`. Hand-tune with a quick debug slider or by editing numbers. Tip: compute `above_slot_N` by rotating the base toward the slot and keeping other angles fixed.
- [ ] Tween between poses (simple lerp with easing in your render loop; no library needed).
- [ ] Attach the instrument to the gripper during carry (`gripper.attach(mesh)`), detach at the end.
- [ ] Hook up to `currentTask`; POST complete. **Checkpoint 2 at 1:45: voice → arm hands an instrument.**

### 1:45–2:45: polish
- [ ] Stop: freeze + red status light. Reset: tween home.
- [ ] Gripper close/open motion; small pause at grip.
- [ ] Status light on the base: green idle, amber busy, red stopped.
- [ ] Highlight (emissive glow) the instrument being moved.
- [ ] Nice default camera angle that shows tray, arm and surgeon together; optional gentle camera drift toward the tray during a handoff.

### Stretch, only after Checkpoint 2 passes: AR scan overlay (~30–45 min, hard cutoff 2:45)
Inspired by surgical AR headsets (Augmedics xvision, Medivis SurgicalAR) that overlay scans onto the patient.
- [ ] When `state.ar.overlayVisible` is true **and** the open study is a CT: show a plane (`PlaneGeometry`) floating just above the patient's abdomen, textured with the current slice image: `"/studies/" + study.slices[state.viewer.sliceIndex]` from the manifest.
- [ ] Look: `MeshBasicMaterial` with `transparent: true`, `opacity: ~0.6`, `blending: AdditiveBlending`, `depthWrite: false`, so black areas vanish and the anatomy glows. Add a thin cyan outline frame and a small floating label `CT · slice 42/60`.
- [ ] Map slice index to position along the body (head-to-feet axis), so "forward ten slices" visibly moves the plane through the patient. Lie the plane horizontally like an axial slice, or stand it upright facing the camera if horizontal is hard to read; pick whichever looks better.
- [ ] Preload textures for the stack with `TextureLoader` when the study opens (Person 4 already preloads the same files; the browser cache makes this cheap).
- [ ] Fade in/out over ~300ms on toggle. Hide when no study is open, or when an X-ray is open.
- [ ] Tell Persons 1 and 2 when it's working, so they add `ar.toggle_overlay` / `toggle_ar_overlay`. Until then, test by editing the fixture.

### 2:45–4:00: freeze
- [ ] Bug fixes only. Check performance on the demo laptop (aim for smooth 60fps; turn off shadows if it lags).

## Done when
- [ ] Hand, return, stop and reset all animate correctly, driven only by state.
- [ ] Each instrument is recognizable with its label.
- [ ] It looks good on the projector from the default camera.

## Cut order if behind
AR overlay (it's a stretch; skip it entirely if Checkpoint 2 is late) → gripper finger motion → camera drift → shadows → surgeon figure (keep just the marker).
