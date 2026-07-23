import { test, expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";

test("captures a reproducible workspace UI evidence packet", async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  const networkFailures: Array<{ url: string; method: string; error?: string }> = [];
  page.on("console", (message) => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", (request) => { networkFailures.push({ url: request.url(), method: request.method(), error: request.failure()?.errorText }); });

  await page.goto("/w/curve/issues", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();

  const screenshotPath = testInfo.outputPath("workspace.png");
  const accessibilityPath = testInfo.outputPath("accessibility.yml");
  const manifestPath = testInfo.outputPath("evidence.json");
  await page.screenshot({ path: screenshotPath, fullPage: true });
  const accessibilitySnapshot = await page.locator("body").ariaSnapshot();
  const manifest = { scenarioKey: "workspace-issues-smoke", testRunId: testInfo.testId, route: "/w/curve/issues", viewport: page.viewportSize(), browser: testInfo.project.name, environment: "playwright-demo", commitRevision: process.env.GITHUB_SHA ?? "working-tree", consoleErrors, networkFailures, accessibilitySnapshot, capturedAt: new Date().toISOString() };
  await writeFile(accessibilityPath, accessibilitySnapshot ?? "", "utf8");
  await writeFile(manifestPath, JSON.stringify({ ...manifest, screenshotPath, accessibilityPath }, null, 2), "utf8");
  await testInfo.attach("ui-evidence-manifest", { path: manifestPath, contentType: "application/json" });
  await testInfo.attach("ui-evidence-screenshot", { path: screenshotPath, contentType: "image/png" });
  await testInfo.attach("ui-evidence-accessibility", { path: accessibilityPath, contentType: "text/yaml" });
  expect(manifest.route).toBe("/w/curve/issues");
});
