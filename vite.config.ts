import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Cache the stable framework independently from frequent console releases.
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react-runtime";
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api/v1/dualwan": { target: "http://127.0.0.1:9099" },
      "/api/v1/rpkg-ui": { target: "http://127.0.0.1:9099" },
    },
  },
  preview: {
    host: "0.0.0.0",
    port: 4180,
  },
});
