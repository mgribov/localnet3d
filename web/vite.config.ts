import { defineConfig } from "vite";
const server = "http://127.0.0.1:8420";
export default defineConfig({
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  server: { proxy: { "/live": { target: server, ws: true }, "/login": server } },
});
