import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: "frontend",
  base: "./",
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true },
  build: { outDir: "../dist", emptyOutDir: true, target: "chrome120", sourcemap: false },
  test: {
    root: ".",
    environment: "jsdom",
    include: ["frontend/src/**/*.test.{ts,tsx}"],
  },
});
