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

test("reconciles a canonical initiative across refresh and a second session", async ({ browser, page }) => {
  const name = `Persistent initiative ${Date.now()}`;
  await page.goto("/w/curve/initiatives", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Initiatives" })).toBeVisible();
  await page.getByRole("button", { name: "New initiative" }).click();
  const createDialog = page.getByRole("dialog", { name: "Create a new initiative" });
  await createDialog.getByLabel("Name").fill(name);
  await createDialog.getByLabel("Description").fill("Created through the canonical initiative service.");
  const createResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/initiatives") && response.request().method() === "POST");
  await createDialog.getByRole("button", { name: "Create initiative", exact: true }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.status(), await createResponse.text()).toBe(201);
  await expect(createDialog).toBeHidden();
  await expect(page.getByRole("button", { name: `Open ${name} initiative detail` })).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: `Open ${name} initiative detail` })).toBeVisible();

  const secondContext = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const secondPage = await secondContext.newPage();
  await secondPage.goto("/w/curve/initiatives", { waitUntil: "domcontentloaded" });
  await expect(secondPage.getByRole("button", { name: `Open ${name} initiative detail` })).toBeVisible();

  await secondPage.goto("/w/curve/roadmap", { waitUntil: "domcontentloaded" });
  await secondPage.getByRole("button", { name: "Open Next-generation navigation project detail" }).click();
  await expect(secondPage.getByRole("heading", { name: "Next-generation navigation" })).toBeVisible();
  await secondPage.reload({ waitUntil: "domcontentloaded" });
  await expect(secondPage.getByRole("heading", { name: "Next-generation navigation" })).toBeVisible();

  const searchResponse = await secondPage.request.get("/api/v1/search?q=navigation&page%5Bsize%5D=10");
  expect(searchResponse.ok()).toBe(true);
  const search = await searchResponse.json() as { data: Array<{ type: string; title: string }>; meta: { nextCursor: string | null } };
  expect(search.data).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: "issue" }),
    expect.objectContaining({ type: "project", title: "Next-generation navigation" }),
  ]));
  expect(search.meta).toHaveProperty("nextCursor");
  await secondContext.close();
});
