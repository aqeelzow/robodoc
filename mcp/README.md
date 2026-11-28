# RoboDoc VoiceOS integration (Person 1)

VoiceOS launches `index.js` over stdio. Each tool posts `{ type, args, source: "voice" }` to the bridge at `http://localhost:3000/api/command` and speaks back the bridge's `message`.

```
VoiceOS ──stdio──▶ mcp/index.js ──POST /api/command──▶ bridge server (:3000)
```

## Files
| File | What |
|---|---|
| `tools.js` | The one list of tools: names, descriptions, input schemas, bridge command, confirmation cards |
| `index.js` | MCP server (stdio). Validates args, posts to the bridge, returns spoken text |
| `voiceos.integration.json` | VoiceOS manifest, generated from `tools.js` by `npm run manifest`. Don't hand-edit |
| `build-manifest.js` | Writes the manifest |
| `smoke.js` | Plays the demo script's tool calls through the MCP server against the running bridge |
| `PHRASES.md` | What to say for each demo line |
| `test/` | Stdio tests against a fake bridge |

## Install by URL (VoiceOS asks for an "MCP server URL")
1. Start the bridge (P2's `npm run dev`, port 3000).
2. In `mcp/`: `npm run http`. It prints `paste http://localhost:8787/mcp into VoiceOS`.
3. Paste **`http://localhost:8787/mcp`** into VoiceOS.
4. If VoiceOS won't accept `http://localhost` (it may connect from its cloud, or require https), open a public tunnel in another terminal:
   `npx cloudflared tunnel --url http://localhost:8787`
   and paste the printed `https://<random>.trycloudflare.com` address **with `/mcp` on the end**. The address changes every time you restart the tunnel.

Change the port with `PORT=9000 npm run http`. Confirmation cards live in `voiceos.integration.json`, so they only appear with the folder install below, not with a URL install.

## Install from folder (stdio)
1. `npm install` in `mcp/` (or at the repo root once the workspace `package.json` from P2 is merged).
2. Start the bridge (`npm run dev` at the repo root, P2's server on port 3000).
3. `npm run smoke` in `mcp/`. Every line should be ✓ except the deliberate "while busy" one.
4. VoiceOS: **Settings → Agent Mode → Integrations → Install from folder**, pick this `mcp/` folder. VoiceOS reads `voiceos.integration.json` and runs `node index.js`.
5. Say "ping RoboDoc". It should answer "RoboDoc online."

If VoiceOS can't start the server (node not found, or it doesn't run from this folder), run `npm run manifest:local`. That pins this laptop's node binary and the absolute path to `index.js`. Don't commit that version. Then press **Reload** on the integration.

After editing `tools.js`: `npm run manifest`, then **Reload** in VoiceOS (it re-reads the manifest and restarts the server; tools update on the next turn).

## Tools (16)
`ping`, `hand_instrument`, `return_instrument`, `swap_instruments`, `count_instruments`, `resume_robot`, `reset_robot`, `list_studies`, `open_study`, `change_slice`, `zoom_image`, `set_window`, `reset_view`, `close_study`, `toggle_ar_overlay`, `reset_all`.

Confirmation cards: `hand_instrument` and `return_instrument` show an editable instrument picker; `reset_robot` and `reset_all` show what will happen. There is no voice stop: stop is the on-screen STOP button or Ctrl+Alt. Viewer tools are instantly reversible, so they don't ask either. Users can switch any card off with the integration's "Asks first" toggle, so you can turn them off for a fast rehearsal and back on for judges.

## Environment
| Variable | Default | |
|---|---|---|
| `ROBODOC_BRIDGE_URL` | `http://localhost:3000` | Bridge server |
| `ROBODOC_TIMEOUT_MS` | `8000` | Per request |
| `ROBODOC_AR` | on | `0` hides `toggle_ar_overlay` if the AR overlay gets cut |

Note: `ROBODOC_AR=0` only changes what the MCP server lists. The manifest still names the tool, so for the demo either keep it or set `"disabled": true` on it in the manifest.

## Rules
- Never write to stdout in `index.js`; it corrupts the stdio protocol. Logs go to stderr (`console.error`).
- If the bridge isn't running, tools answer "The OR system isn't running." instead of throwing.
