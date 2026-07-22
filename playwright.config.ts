import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results/ui-evidence",
  timeout: 60_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["line"], ["json", { outputFile: "test-results/ui-evidence/results.json" }]] : "list",
  use: { baseURL: "http://127.0.0.1:3100", trace: "on", screenshot: "only-on-failure", video: "off", ...devices["Desktop Chrome"] },
  webServer: { command: "CURVE_DEMO_MODE=true KANBAN_PERSISTENCE_MODE=demo npm run dev -- --hostname 127.0.0.1 --port 3100", url: "http://127.0.0.1:3100/api/health", reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
