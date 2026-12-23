import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    // The color test reads these files.
    css: { include: [/src\/.*\.css/] },
    setupFiles: ["./src/test/setup.ts"],
    // The longest App test needs about 5 s on the Windows machines of GitHub Actions.
    testTimeout: 15_000,
  },
});
