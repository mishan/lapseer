import { defineConfig } from "vite"

export default defineConfig({
  // Relative, so the same build serves from GitHub Pages' /lapseer/ and telemetrist's /lapseer/.
  base: "./",
  worker: { format: "es" },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
})
