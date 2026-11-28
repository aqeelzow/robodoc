// HTTP mode: the URL VoiceOS gets when installing by "MCP server URL".
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startHttp } from "../index.js";

test("streamable HTTP lists tools and calls them", async () => {
  const srv = startHttp(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const url = new URL(`http://127.0.0.1:${srv.address().port}/mcp`);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(url));
  const { tools } = await client.listTools();
  assert.equal(tools.length, 16);
  const res = await client.callTool({ name: "ping", arguments: {} });
  assert.match(res.content[0].text, /RoboDoc online/);
  await client.close();
  srv.close();
});
