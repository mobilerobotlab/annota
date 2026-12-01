import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.API_URL || "http://127.0.0.1:5180";

export default defineConfig({
  root: "client",
  plugins: [react()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: 5181,
    proxy: { "/api": { target: api, changeOrigin: false } },
  },
});
