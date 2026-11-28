# VoiceOR web app

```bash
cd web
npm install
npm run dev        # http://localhost:5173, proxies /api to the bridge server on :3000
```

- Without the bridge server running, the page shows `shared/fixtures/state.json` and an "Offline (fixture)" badge.
- **Person 3:** export `createOR(el, manifest)` returning `{ update(state) }` from `src/or/index.js`.
- **Person 4:** export `createViewer(el, manifest)` returning `{ update(state) }` from `src/viewer/index.js`.
- `main.js` picks both up automatically when the files exist, so you don't need to edit it.
- STOP button and the **Esc** key send `robot.stop`. Reset all sends `system.reset_all`.

## Study images

Already generated in `public/studies/`. To regenerate (dates follow today's date):

```bash
pip install pillow numpy
python3 scripts/gen_phantoms.py            # run from the repo root
python3 scripts/gen_phantoms.py --date 2026-11-28
```
