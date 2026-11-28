#!/usr/bin/env node
/**
 * Plays the demo script's tool calls through the MCP server, exactly as
 * VoiceOS would call them, against the running bridge. Use it to check the
 * MCP side end to end without speaking:  npm run smoke
 */
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const steps = [
  ["reset_all", {}, "(between judges)"],
  ["ping", {}, "ping RoboDoc"],
  ["open_study", { modality: "CT", when: "tuesday" }, "Pull up Jordan's CT from Tuesday."],
  ["change_slice", { position: "middle" }, "Go to the middle."],
  ["zoom_image", { action: "in", region: "upper_right" }, "Zoom into the upper right."],
  ["set_window", { preset: "soft_tissue" }, "Switch to soft tissue window."],
  ["toggle_ar_overlay", { visible: true }, "Show the overlay."],
  ["change_slice", { delta: 10 }, "Go forward ten slices."],
  ["hand_instrument", { instrument: "scalpel" }, "Hand me the scalpel."],
  ["hand_instrument", { instrument: "forceps" }, "Hand me the forceps. (while busy)"],
  ["stop_robot", {}, "Stop!"],
  ["reset_robot", {}, "Reset."],
  ["hand_instrument", { instrument: "scalpel" }, "Hand me the scalpel."],
  ["wait", 7000],
  ["count_instruments", {}, "Count instruments."],
  ["open_study", { modality: "XR", when: "today" }, "Show me today's chest X-ray."],
  ["return_instrument", { instrument: "scalpel" }, "Return the scalpel."],
  ["wait", 7000],
  ["count_instruments", {}, "Count instruments."],
  ["reset_all", {}, "Reset all."],
];

const client = new Client({ name: "smoke", version: "0" });
await client.connect(
  new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL("./index.js", import.meta.url))], stderr: "ignore" }),
);
let failures = 0;
for (const [name, args, said] of steps) {
  if (name === "wait") {
    await new Promise((r) => setTimeout(r, args));
    continue;
  }
  const t = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const mark = res.isError ? "✗" : "✓";
  if (res.isError && !said.includes("busy")) failures++;
  console.log(`${mark} "${said}" → ${name} ${JSON.stringify(args)} (${Date.now() - t} ms)\n    ${res.content[0].text}`);
}
await client.close();
process.exit(failures ? 1 : 0);
