import { defineConfig, devices } from "@playwright/test"

const scratch = process.env.TMPDIR ?? "/tmp"

export default defineConfig({
  testDir: "e2e",
  outputDir: `${scratch}/lapseer-playwright`,
  // Searches take a second or two; a slow CI runner several.
  timeout: 60_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: "http://127.0.0.1:4173/" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  ],
  // The built page, as GitHub Pages and telemetrist serve it.
  webServer: {
    command: "npx vite preview web --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: !process.env.CI,
  },
})
