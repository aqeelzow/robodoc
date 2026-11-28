import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { COMMAND } from "../shared/commands.js";
import { parseCommand } from "./parser.js";
import { createStore } from "./state.js";
import { loadManifest } from "./studies.js";

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
export const manifestPath = path.resolve(moduleDir, "../web/public/studies/manifest.json");
const webRoot = path.resolve(moduleDir, "../web");
const publicRoot = path.join(webRoot, "public");
const distRoot = path.join(webRoot, "dist");
// In production (e.g. Render) serve the built site from web/dist instead of the source page.
const serveDist = process.env.NODE_ENV === "production" && existsSync(path.join(distRoot, "index.html"));

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

function send(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

function inside(root, candidate) {
  const resolved = path.resolve(candidate);
  return resolved === root || resolved.startsWith(root + path.sep);
}

function serveUi(res, pathname) {
  let filePath;
  const root = serveDist ? distRoot : publicRoot;
  if (pathname === "/" || pathname === "/index.html") {
    filePath = path.join(serveDist ? distRoot : webRoot, "index.html");
  } else {
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return false;
    }
    filePath = path.resolve(root, "." + decoded);
    if (!inside(root, filePath)) return false;
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) return false;
  const type = CONTENT_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  createReadStream(filePath).pipe(res);
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(Object.assign(new Error("Body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("That wasn't valid JSON."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function createApp({
  manifest,
  timeoutMs = Number(process.env.TASK_TIMEOUT_MS ?? 6000),
  swapTimeoutMs = process.env.SWAP_TIMEOUT_MS != null ? Number(process.env.SWAP_TIMEOUT_MS) : Math.round(timeoutMs * 5 / 3),
  now,
  initial = process.env.INITIAL_STATE === "fixture" ? "fixture" : "clean",
  quiet = false,
} = {}) {
  if (!manifest) throw new Error("createApp needs a studies manifest");
  const store = createStore({ manifest, now, initial });
  const clients = new Set();
  let timer = null;
  let armedId = null;

  function disarm() {
    clearTimeout(timer);
    timer = null;
    armedId = null;
  }

  function broadcast(result) {
    const chunks = [`event: state\ndata: ${JSON.stringify(result.state)}\n\n`];
    if (result.logEntry) chunks.push(`event: log\ndata: ${JSON.stringify(result.logEntry)}\n\n`);
    const payload = chunks.join("");
    for (const client of clients) {
      try {
        client.write(payload);
      } catch {
        clients.delete(client);
      }
    }
  }

  // Auto-complete fallback per action: a swap is two handoffs in one motion, so it gets longer.
  function timeoutFor(task) {
    return task.action === "swap" ? swapTimeoutMs : timeoutMs;
  }

  function arm(task) {
    disarm();
    armedId = task.id;
    timer = setTimeout(() => {
      if (armedId !== task.id) return;
      armedId = null;
      timer = null;
      const result = store.complete(task.id, "timeout");
      if (!quiet) console.log(`[timeout] ${result.ok ? "ok" : "no"} ${result.message}`);
      settle(result); // arms the timer again if a queued job just started
    }, timeoutFor(task));
  }

  function settle(result) {
    if (result.clearTask || !result.state.robot.currentTask) disarm();
    if (result.task) arm(result.task);
    broadcast(result);
    return result;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (req.method === "GET" && url.pathname === "/api/state") {
        send(res, 200, store.getState());
        return;
      }

      if (req.method === "GET" && url.pathname === "/health") {
        send(res, 200, { ok: true });
        return;
      }

      if (req.method === "GET" && url.pathname === "/studies/manifest.json") {
        send(res, 200, manifest);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/events") {
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(`event: state\ndata: ${JSON.stringify(store.getState())}\n\n`);
        clients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(ping);
          }
        }, 15000);
        req.on("close", () => {
          clearInterval(ping);
          clients.delete(res);
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/estop") {
        const result = settle(store.dispatch({ type: COMMAND.STOP, args: {}, source: "estop" }));
        if (!quiet) console.log(`[estop] ${result.ok ? "ok" : "no"} ${result.message}`);
        send(res, 200, { ok: result.ok, message: result.message, state: result.state });
        req.resume();
        return;
      }

      if (req.method === "POST" && (url.pathname === "/api/command" || url.pathname === "/api/text" || url.pathname === "/api/robot/complete")) {
        const body = await readBody(req);
        let result;
        if (url.pathname === "/api/text") {
          const parsed = parseCommand(body.text);
          const command = parsed
            ? { type: parsed.type, args: parsed.args, source: "manual" }
            : { type: "unknown", args: { text: String(body.text ?? "") }, source: "manual" };
          result = settle(store.dispatch(command));
        } else if (url.pathname === "/api/robot/complete") {
          if (!body.taskId) {
            send(res, 200, { ok: false, message: "Tell me which task finished.", state: store.getState() });
            return;
          }
          result = settle(store.complete(body.taskId, "scene"));
        } else {
          if (!body.type || typeof body.type !== "string") {
            send(res, 200, { ok: false, message: "Tell me what to do.", state: store.getState() });
            return;
          }
          result = settle(store.dispatch({
            type: body.type,
            args: body.args ?? {},
            source: body.source,
          }));
        }
        if (!quiet) {
          console.log(`[${result.logEntry?.source ?? "state"}] ${body.type ?? body.text ?? "complete"} ${result.ok ? "ok" : "no"} ${result.message}`);
        }
        send(res, 200, { ok: result.ok, message: result.message, state: result.state });
        return;
      }

      // VoiceOS MCP endpoint on the same port, so one free service runs everything (set MOUNT_MCP=1).
      if (process.env.MOUNT_MCP === "1" && url.pathname === "/mcp") {
        const { handleMcpHttp } = await import("../mcp/index.js");
        await handleMcpHttp(req, res);
        return;
      }

      if (req.method === "GET" && serveUi(res, url.pathname)) return;
      send(res, 404, { ok: false, message: "Not found." });
    } catch (error) {
      const status = error.status ?? 500;
      send(res, status, { ok: false, message: status === 400 ? "That wasn't valid JSON." : "The bridge hit an error." });
    }
  });

  server.store = store;
  server.disarm = disarm;
  return server;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectRun()) {
  const manifest = loadManifest(manifestPath);
  const port = Number(process.env.PORT ?? 3000);
  // The mounted MCP endpoint posts commands back to this same bridge.
  process.env.ROBODOC_BRIDGE_URL ||= `http://127.0.0.1:${port}`;
  const server = createApp({ manifest });
  server.listen(port, "0.0.0.0", () => {
    console.log(`VoiceOR bridge listening on http://localhost:${port}`);
  });
}
