import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // The color test reads this file.
    css: { include: [/src\/index\.css/] },
    setupFiles: ["./src/test/setup.ts"],
  },
});
