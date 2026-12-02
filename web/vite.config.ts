import { defineConfig, type Plugin } from "vite"

// The built page fetches nothing but itself: no network, no inline script.
// Only in the build, since the dev server injects its own styles and client.
const CSP =
  "default-src 'self'; connect-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'"
const csp: Plugin = {
  name: "lapseer-csp",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
      injectTo: "head-prepend",
    },
  ],
}

export default defineConfig({
  // Relative, so the same build serves from GitHub Pages' /lapseer/ and telemetrist's /lapseer/.
  base: "./",
  plugins: [csp],
  worker: { format: "es" },
  build: { target: "es2022", outDir: "dist", emptyOutDir: true },
})
