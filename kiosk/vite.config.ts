import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";

const proxy = {
  "/uploads": { target: "http://localhost:3008", changeOrigin: true },
  "/api": { target: "http://localhost:3008", changeOrigin: true },
};

export default defineConfig(({ mode }) => {
  if (mode === "lab") {
    // Hidden perception lab: HTTPS (camera on phones), own models folder, own output.
    return {
      plugins: [react(), basicSsl()],
      publicDir: "lab-public",
      server: { host: true, port: 5175, proxy },
      build: {
        outDir: "dist-lab",
        rollupOptions: {
          input: {
            main: resolve(__dirname, "index.html"),
            lab: resolve(__dirname, "lab.html"),
          },
        },
      },
    };
  }
  return {
    plugins: [react()],
    server: { port: 5174, proxy },
  };
});
