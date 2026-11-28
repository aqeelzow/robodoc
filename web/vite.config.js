import { defineConfig } from "vite";

export default defineConfig({
  server: {
    port: 5173,
    // Bridge server (Person 2) runs on :3000. SSE works through this proxy.
    proxy: { "/api": "http://localhost:3000" },
    // Allow importing shared/fixtures/state.json from outside web/.
    fs: { allow: [".."] },
  },
});
