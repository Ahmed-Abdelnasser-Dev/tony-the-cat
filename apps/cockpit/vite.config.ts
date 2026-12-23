import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/**
 * pdf.js asks for its character maps, standard fonts and image decoders by file name, so they are
 * served and built under their own names in `pdfjs/`. Without the decoders scanned pages are blank.
 */
function pdfAssets(): Plugin {
  const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  // QuickJS only runs the scripts inside a PDF, which Tony does not.
  const files = ["cmaps", "standard_fonts", "wasm"].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((name) => !name.startsWith("quickjs"))
      .map((name) => `${dir}/${name}`)
  );
  return {
    name: "pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const file = (req.url ?? "").slice(1).split("?")[0];
        if (!files.includes(file)) return next();
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        if (file.endsWith(".js")) res.setHeader("Content-Type", "text/javascript");
        res.end(readFileSync(join(root, file)));
      });
    },
    generateBundle() {
      for (const file of files) {
        this.emitFile({ type: "asset", fileName: `pdfjs/${file}`, source: readFileSync(join(root, file)) });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfAssets()],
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
