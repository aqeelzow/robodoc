#!/usr/bin/env node
/**
 * RoboDoc MCP server. VoiceOS launches this over stdio.
 *
 *   VoiceOS ──stdio──▶ mcp/index.js ──POST /api/command──▶ bridge server (:3000)
 *
 * Every tool is a thin wrapper: POST { type, args, source: "voice" } to the
 * bridge and return its spoken `message`. Never write to stdout here except
 * through the MCP transport; logs go to stderr.
 */
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import http from "node:http";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { enabledTools } from "./tools.js";

export const BRIDGE_URL = (process.env.ROBODOC_BRIDGE_URL || "http://localhost:3000").replace(/\/+$/, "");
const TIMEOUT_MS = Number(process.env.ROBODOC_TIMEOUT_MS || 8000);
export const OFFLINE_MESSAGE = "The OR system isn't running.";

const log = (...args) => console.error("[robodoc-mcp]", ...args);

const INSTRUMENT_SYNONYMS = {
  clamp: "hemostat",
  clamps: "hemostat",
  needle_holder: "needle_driver",
  needleholder: "needle_driver",
  tweezers: "forceps",
  pickups: "forceps",
  knife: "scalpel",
  blade: "scalpel",
  sucker: "suction",
};

/** POST one command to the bridge. Always resolves to { ok, message }. */
export async function send(type, args = {}, { bridgeUrl = BRIDGE_URL, timeoutMs = TIMEOUT_MS } = {}) {
  let res;
  try {
    res = await fetch(`${bridgeUrl}/api/command`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type, args, source: "voice" }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    log(`bridge unreachable for ${type}:`, err?.cause?.code || err?.name || err);
    return { ok: false, message: OFFLINE_MESSAGE };
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    // fall through
  }
  if (!body || typeof body.message !== "string") {
    log(`bad bridge response for ${type}: HTTP ${res.status}`);
    return { ok: false, message: res.ok ? "The OR system gave an empty answer." : "The OR system had an error." };
  }
  return { ok: body.ok !== false && res.ok, message: body.message, state: body.state };
}

/**
 * Keep only known, defined arguments and check them against the tool's schema.
 * Arguments can be edited on a confirmation card, so validate here too.
 * Returns { args } or { error } with a short spoken message.
 */
export function cleanArgs(tool, raw) {
  const props = tool.inputSchema.properties || {};
  const input = raw && typeof raw === "object" ? raw : {};
  const args = {};

  for (const [key, schema] of Object.entries(props)) {
    let value = input[key];
    if (value === undefined || value === null || value === "") continue;

    if ((key === "instrument" || key === "give" || key === "take") && typeof value === "string") {
      const k = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
      value = INSTRUMENT_SYNONYMS[k] || k;
    }
    if (schema.type === "integer" || schema.type === "number") {
      const n = Number(value);
      if (!Number.isFinite(n)) return { error: `I need a number for ${key}.` };
      value = schema.type === "integer" ? Math.trunc(n) : n;
    }
    if (schema.type === "boolean" && typeof value === "string") {
      value = !["false", "no", "off", "hide", "0"].includes(value.trim().toLowerCase());
    }
    if (schema.type === "string") {
      value = String(value).trim();
      if (schema.enum && !schema.enum.includes(value)) {
        const ci = schema.enum.find((option) => option.toLowerCase() === value.toLowerCase().replace(/[\s-]+/g, "_"));
        if (!ci) return { error: `I don't know the ${key} "${value}". Options are ${schema.enum.join(", ").replaceAll("_", " ")}.` };
        value = ci;
      }
    }
    args[key] = value;
  }

  for (const key of tool.inputSchema.required || []) {
    if (args[key] === undefined) return { error: `Which ${key.replaceAll("_", " ")}?` };
  }
  return { args };
}

const text = (message, isError = false) => ({ content: [{ type: "text", text: message }], isError });

/** Run one tool call. Exported for tests. */
export async function callTool(name, rawArgs, options) {
  const tool = enabledTools().find((t) => t.name === name);
  if (!tool) return text(`Unknown tool ${name}.`, true);

  const { args, error } = cleanArgs(tool, rawArgs);
  if (error) return text(error, true);

  if (tool.name === "ping") {
    const bridgeUrl = options?.bridgeUrl || BRIDGE_URL;
    try {
      const res = await fetch(`${bridgeUrl}/api/state`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return text("RoboDoc online.");
    } catch {
      // fall through
    }
    return text(`RoboDoc online, but ${OFFLINE_MESSAGE.charAt(0).toLowerCase()}${OFFLINE_MESSAGE.slice(1)}`, true);
  }

  const started = Date.now();
  const result = await send(tool.command, args, options);
  log(`${name} ${JSON.stringify(args)} -> ${result.ok ? "ok" : "fail"} (${Date.now() - started} ms): ${result.message}`);
  return text(result.message, !result.ok);
}

export function createServer() {
  const server = new Server({ name: "robodoc", version: "0.1.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: enabledTools().map(({ name, title, description, inputSchema, confirmation }) => ({
      name,
      title,
      description,
      inputSchema,
      annotations: {
        title,
        readOnlyHint: !confirmation && ["ping", "count_instruments", "list_studies"].includes(name),
        destructiveHint: Boolean(confirmation),
        openWorldHint: false,
      },
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => callTool(req.params.name, req.params.arguments));

  return server;
}

/**
 * HTTP mode for VoiceOS's "paste an MCP server URL" install. Streamable HTTP,
 * stateless: each POST /mcp gets a fresh server + transport.
 */
export async function handleMcpHttp(req, res) {
    const path = (req.url || "/").split("?")[0];
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "*");
    res.setHeader("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("access-control-expose-headers", "mcp-session-id");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    if (path === "/" || path === "/health") {
      res.writeHead(200, { "content-type": "text/plain" });
      return res.end(`RoboDoc MCP server. Paste this URL into VoiceOS: http://${req.headers.host}/mcp\n`);
    }
    if (path !== "/mcp") return res.writeHead(404).end("Not found. The MCP endpoint is /mcp");
    if (req.method !== "POST") {
      res.writeHead(405, { "content-type": "application/json", allow: "POST" });
      return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
    }

    let raw = "";
    for await (const chunk of req) raw += chunk;
    let body;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }));
    }

    const server = createServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      log("http error:", err);
      if (!res.headersSent) res.writeHead(500).end();
    }
}

export function startHttp(port = Number(process.env.PORT || 8787), host = process.env.HOST || "0.0.0.0") {
  const httpServer = http.createServer(handleMcpHttp);
  httpServer.listen(port, host, () => {
    log(`HTTP mode: paste http://localhost:${port}/mcp into VoiceOS (bridge at ${BRIDGE_URL}, ${enabledTools().length} tools)`);
  });
  return httpServer;
}

async function main() {
  if (process.argv.includes("--http") || process.env.MCP_TRANSPORT === "http") {
    startHttp();
    return;
  }
  const server = createServer();
  await server.connect(new StdioServerTransport());
  log(`ready, bridge at ${BRIDGE_URL}, ${enabledTools().length} tools`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((err) => {
    log("fatal:", err);
    process.exit(1);
  });
}
