import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = `http://127.0.0.1:${process.env.PORT ?? 8787}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the page is served by Vite and talks to the API server.
    proxy: { "/api": server, "/files": server },
  },
  build: { outDir: "dist", chunkSizeWarningLimit: 1500 },
});
