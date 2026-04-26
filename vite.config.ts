import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = process.env.SCRIPT_STUDIO_API_PORT ?? "4317";
const clientPort = Number(process.env.SCRIPT_STUDIO_CLIENT_PORT ?? 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    port: clientPort,
    host: "127.0.0.1",
    fs: {
      strict: false
    },
    proxy: {
      "/api": `http://127.0.0.1:${apiPort}`
    }
  },
  appType: "spa"
});
