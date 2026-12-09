import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Node-only unit tests for pure helpers (classification, proxy routing, etc.) — no React/DOM needed.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
