import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    // speech-commands (Person 2's local estop) imports Node's util.promisify; give the browser a stand-in.
    alias: { util: fileURLToPath(new URL("./src/shims/util.js", import.meta.url)) },
  },
  server: {
    port: 5173,
    // Bridge server (Person 2) runs on :3000. SSE works through this proxy.
    proxy: { "/api": "http://localhost:3000" },
    // Allow importing shared/fixtures/state.json from outside web/.
    fs: { allow: [".."] },
  },
});
