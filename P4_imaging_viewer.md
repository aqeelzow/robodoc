# Person 4: Imaging Viewer

**You own:** `web/src/viewer/`.
**You depend on:** state from SSE (fixture until 0:30), the studies manifest and images from Person 5 (phantom CT by 0:30). Person 5 owns the page layout and passes you state.
**Others depend on you for:** the second half of the demo: pulling up and manipulating scans by voice.

Read SPEC.md sections 4.1, 4.3 and 4.4.

---

## Your interface (agree with Person 5 at 0:00)
```js
// web/src/viewer/index.js
export function createViewer(containerEl, manifest)   // manifest = parsed /studies/manifest.json
{ update(state) }                                       // called on every SSE state event
```
Manual controls send commands, **never change local state directly**:
```js
fetch("/api/command", { method: "POST", headers: {"Content-Type":"application/json"},
  body: JSON.stringify({ type: "imaging.zoom", args: { action: "in" }, source: "manual" }) })
```

## State you read (`state.viewer`)
| Field | Meaning |
|---|---|
| `studyId` | `null` → show study list; else show that study |
| `sliceIndex` | index into `study.slices` |
| `zoom` | 1–8 |
| `pan` | `{x, y}`, normalized: ±1 = full image width/height from center. `x:-0.5, y:-0.5` = looking at the upper-left quadrant |
| `window` | preset name → `study.windows[name] = [low, high]` on 8-bit intensity |

4-hour scope: two studies (CT stack + chest X-ray). No MRI, no compare.

## Tasks

### 0:00–0:30: canvas basics
- [ ] Canvas that fills its container, handles resize and devicePixelRatio.
- [ ] Draw a single image (use any placeholder PNG until Person 5's phantoms arrive) with zoom + pan applied via `ctx.setTransform`.
- [ ] Black background, image centered and fit to the panel at zoom 1.

### 0:30–1:00: stacks + state
- [ ] Load the manifest; on `studyId` change, **preload every slice** (`new Image()` per slice, wait for all), show a small loading spinner.
- [ ] Render `sliceIndex`, `zoom`, `pan` from state. **Checkpoint 1 at 1:00: changing the fixture/state changes the image.**
- [ ] Study list view when `studyId` is null: cards with modality, body part, description, date, each with an "Open" button (sends `imaging.open_study` with `studyId`).

### 1:00–1:45: windowing + transitions
- [ ] Window presets: draw the slice to an offscreen canvas, apply contrast stretch per pixel (`v' = clamp((v - low) * 255 / (high - low))`) with `getImageData`, cache the result per slice+preset. (Alternative if slow: CSS `filter: contrast() brightness()` on the canvas; good enough for the demo.)
- [ ] **Animate** zoom and pan changes over ~300ms (lerp displayed values toward state values in a `requestAnimationFrame` loop). Voice changes must be *visible*, not instant jumps.
- [ ] **Checkpoint 2 at 1:45: voice opens the CT and zooms into a region.**

### 1:45–2:45: HUD + manual controls
- [ ] Match the conventions of the PACS viewers surgeons already use in the OR, so it feels familiar: near-black UI, no rounded "app" styling, thin gray borders, small monospace text, the window label written as `W/L` with the preset name.
- [ ] PACS-style overlay text in the corners (monospace, white/yellow on black):
  - top-left: patient name, age, ID
  - top-right: study description, date, modality
  - bottom-left: `Slice 42 / 120`, `Zoom 2.0×`
  - bottom-right: `W/L: Soft tissue`
- [ ] Heads-up for Person 3's AR overlay stretch: they texture a plane with the same slice files from the manifest. Don't rename or move files without telling them.
- [ ] A thin slice-position scrollbar on the right edge.
- [ ] Mouse wheel → `imaging.slice {delta: ±1}`; buttons for zoom in/out, window presets, reset, close.
- [ ] Brief flash/highlight of the HUD field that just changed (e.g. zoom level pulses when it changes) so the audience notices.

### 2:45–4:00: freeze
- [ ] Bug fixes only. Test with the real manifest and all images on the demo laptop.

## Done when
- [ ] Open, slice, zoom (including regions), window, reset and close all visibly work from state.
- [ ] Scrolling through the CT stack is instant (preloaded).
- [ ] It looks like a real radiology viewer.

## Cut order if behind
HUD highlight flash → scrollbar → per-pixel windowing (use CSS filter) → mouse wheel.
