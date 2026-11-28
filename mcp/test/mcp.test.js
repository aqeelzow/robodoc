// End-to-end over stdio: spawns index.js exactly like VoiceOS does, against a fake bridge.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { TOOLS } from "../tools.js";

const serverPath = fileURLToPath(new URL("../index.js", import.meta.url));
const manifest = JSON.parse(readFileSync(new URL("../voiceos.integration.json", import.meta.url)));
const received = [];
let bridge, client, port;

async function connect(env) {
  const c = new Client({ name: "test", version: "0" });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], env: { ...process.env, ...env }, stderr: "ignore" }));
  return c;
}

before(async () => {
  bridge = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/api/state") return res.end("{}");
      const cmd = JSON.parse(body);
      received.push(cmd);
      const ok = cmd.args.instrument !== "forceps";
      res.end(JSON.stringify({ ok, message: ok ? `did ${cmd.type}` : "Forceps are already with the surgeon.", state: {} }));
    });
  });
  await new Promise((r) => bridge.listen(0, r));
  port = bridge.address().port;
  client = await connect({ ROBODOC_BRIDGE_URL: `http://127.0.0.1:${port}` });
});

after(async () => {
  await client?.close();
  bridge?.close();
});

test("lists every tool, matching the manifest", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), manifest.tools.map((t) => t.name).sort());
  for (const t of tools) {
    const m = manifest.tools.find((x) => x.name === t.name);
    assert.deepEqual(t.inputSchema, m.inputSchema, `${t.name} schema drift; run npm run manifest`);
    assert.ok(t.description.length > 40, `${t.name} needs a real description`);
  }
  assert.equal(tools.length, 16);
});

test("voice stop is not exposed: STOP is the on-screen button and Ctrl+Alt only", () => {
  assert.ok(!manifest.tools.some((t) => t.name === "stop_robot"));
  assert.ok(!TOOLS.some((t) => t.command === "robot.stop"));
});

test("confirmation cards only on robot motion and resets", () => {
  const withCard = manifest.tools.filter((t) => t.confirmation).map((t) => t.name).sort();
  assert.deepEqual(withCard, ["hand_instrument", "reset_all", "reset_robot", "resume_robot", "return_instrument", "swap_instruments"]);
  for (const t of manifest.tools.filter((x) => x.confirmation)) {
    const items = t.confirmation.root.footer[0].items;
    assert.equal(items.filter((i) => i.role === "confirm").length, 1);
    assert.equal(items.filter((i) => i.role === "cancel").length, 1);
    const binds = JSON.stringify(t.confirmation).match(/\{\{(\w+)\}\}/g) || [];
    for (const b of binds) assert.ok(b.slice(2, -2) in t.inputSchema.properties, `${t.name} binds unknown ${b}`);
  }
});

test("every tool posts its bridge command with source voice", async () => {
  received.length = 0;
  const sample = {
    hand_instrument: { instrument: "scalpel" },
    return_instrument: { instrument: "scalpel" },
    swap_instruments: { give: "suction", take: "hemostat" },
    open_study: { modality: "CT", when: "tuesday" },
    change_slice: { position: "middle" },
    zoom_image: { action: "in", region: "upper_right" },
    set_window: { preset: "soft_tissue" },
    toggle_ar_overlay: { visible: true },
  };
  for (const t of TOOLS.filter((x) => x.command)) {
    const res = await client.callTool({ name: t.name, arguments: sample[t.name] || {} });
    assert.equal(res.isError, false, `${t.name}: ${res.content[0].text}`);
    assert.equal(res.content[0].text, `did ${t.command}`);
  }
  assert.deepEqual(received.map((c) => c.type), TOOLS.filter((x) => x.command).map((x) => x.command));
  assert.ok(received.every((c) => c.source === "voice"));
  assert.deepEqual(received.find((c) => c.type === "imaging.zoom").args, { action: "in", region: "upper_right" });
});

test("bridge errors come back as spoken isError text", async () => {
  const res = await client.callTool({ name: "hand_instrument", arguments: { instrument: "forceps" } });
  assert.equal(res.isError, true);
  assert.equal(res.content[0].text, "Forceps are already with the surgeon.");
});

test("synonyms, numbers and nulls are cleaned before sending", async () => {
  received.length = 0;
  await client.callTool({ name: "hand_instrument", arguments: { instrument: "Clamp" } });
  await client.callTool({ name: "change_slice", arguments: { delta: "-5", index: null } });
  await client.callTool({ name: "set_window", arguments: { preset: "soft tissue" } });
  assert.deepEqual(received.map((c) => c.args), [{ instrument: "hemostat" }, { delta: -5 }, { preset: "soft_tissue" }]);
});

test("swap_instruments sends give and take, synonyms resolved, and its card binds both", async () => {
  received.length = 0;
  const res = await client.callTool({ name: "swap_instruments", arguments: { give: "sucker", take: "Clamp" } });
  assert.equal(res.isError, false);
  assert.deepEqual(received, [{ type: "robot.swap_instrument", args: { give: "suction", take: "hemostat" }, source: "voice" }]);
  const missing = await client.callTool({ name: "swap_instruments", arguments: { give: "suction" } });
  assert.equal(missing.isError, true);
  assert.equal(received.length, 1);
  const tool = manifest.tools.find((t) => t.name === "swap_instruments");
  const binds = JSON.stringify(tool.confirmation).match(/\{\{(\w+)\}\}/g).sort();
  assert.deepEqual(binds, ["{{give}}", "{{take}}"]);
  assert.match(tool.description, /hand me the suction and take the hemostat/);
  assert.match(TOOLS.find((t) => t.name === "hand_instrument").description, /queues them/);
});

test("bad arguments are rejected without calling the bridge", async () => {
  received.length = 0;
  const a = await client.callTool({ name: "hand_instrument", arguments: { instrument: "spoon" } });
  const b = await client.callTool({ name: "zoom_image", arguments: {} });
  assert.equal(a.isError, true);
  assert.equal(b.isError, true);
  assert.equal(received.length, 0);
});

test("ping reports online", async () => {
  const res = await client.callTool({ name: "ping", arguments: {} });
  assert.equal(res.content[0].text, "RoboDoc online.");
});

test("bridge down: says the OR system isn't running instead of throwing", async () => {
  const c = await connect({ ROBODOC_BRIDGE_URL: "http://127.0.0.1:1" });
  const res = await c.callTool({ name: "count_instruments", arguments: {} });
  assert.equal(res.isError, true);
  assert.equal(res.content[0].text, "The OR system isn't running.");
  await c.close();
});

test("ROBODOC_AR=0 hides the overlay tool", async () => {
  const c = await connect({ ROBODOC_BRIDGE_URL: `http://127.0.0.1:${port}`, ROBODOC_AR: "0" });
  const { tools } = await c.listTools();
  assert.ok(!tools.some((t) => t.name === "toggle_ar_overlay"));
  await c.close();
});
