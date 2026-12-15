import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      // Rollup miscompiles `let r; (...)(r ||= {})` in @xterm/xterm 6.0.0's ESM build
      // into `void 0 || (n = {})` (ReferenceError in strict mode), crashing DECRQM
      // (`\x1b[?2026$p`) from TUIs like `agy`. Use the CJS bundle which has no dead enum var.
      { find: /^@xterm\/xterm$/, replacement: "@xterm/xterm/lib/xterm.js" },
    ],
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
});
