#!/usr/bin/env node
/**
 * Writes voiceos.integration.json from tools.js so the manifest and the MCP
 * server always list the same tools with the same schemas.
 *
 *   node build-manifest.js             # portable: runs `node index.js` from this folder
 *   node build-manifest.js --absolute  # pins this machine's node binary and an absolute path
 *
 * Use --absolute on the demo laptop if VoiceOS can't find node or index.js.
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLS } from "./tools.js";

const here = dirname(fileURLToPath(import.meta.url));
const absolute = process.argv.includes("--absolute");

const manifest = {
  schemaVersion: 1,
  id: "com.robodoc.voiceor",
  version: "0.1.0",
  name: "RoboDoc",
  summary: "Hands-free operating room: robot scrub assistant, instrument count and CT/X-ray viewer by voice.",
  publisher: { id: "com.robodoc", name: "RoboDoc team" },
  runtime: {
    kind: "local-mcp",
    command: absolute ? process.execPath : "node",
    args: [absolute ? join(here, "index.js") : "index.js"],
  },
  permissions: [{ kind: "network", domains: ["localhost", "127.0.0.1"] }],
  tools: TOOLS.map(({ name, title, description, inputSchema, confirmation }) => ({
    name,
    title,
    description,
    inputSchema,
    ...(confirmation ? { confirmation } : {}),
  })),
};

const out = join(here, "voiceos.integration.json");
writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote ${out} (${manifest.tools.length} tools, runtime: ${manifest.runtime.command} ${manifest.runtime.args.join(" ")})`);
