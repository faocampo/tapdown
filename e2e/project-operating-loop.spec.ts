import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe.configure({ mode: "serial" });

test("shows canonical rollups and publishes only server-frozen project evidence", async ({ page }) => {
  const detailResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/projects/p1") && response.request().method() === "GET");
  await page.goto("/w/curve/roadmap?project=p1", { waitUntil: "domcontentloaded" });
  expect((await detailResponsePromise).ok()).toBe(true);

  await expect(page.getByRole("heading", { name: "Next-generation navigation" })).toBeVisible();
  await expect(page.getByText("1 of 4 issues completed")).toBeVisible();
  await expect(page.getByText("0 blocked · open drill-through")).toBeVisible();
  await expect(page.getByText("No Update Published", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Canonical issue evidence" })).toBeVisible();

  const rejected = await page.request.post("/api/v1/projects/p1/updates", {
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    data: {
      health: "on_track",
      changeSummary: "Attempted browser snapshot",
      confidence: 80,
      sourceSnapshot: { progress: 100 },
    },
  });
  expect(rejected.status()).toBe(422);

  await page.getByLabel("Health").selectOption("at_risk");
  await page.getByLabel("Confidence").fill("65");
  await page.getByLabel("Change summary").fill("Navigation delivery risk increased.");
  await page.getByLabel("Decisions needed").fill("Confirm mitigation owner");
  const updateResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/projects/p1/updates") && response.request().method() === "POST");
  await page.getByRole("button", { name: "Publish update" }).click();
  const updateResponse = await updateResponsePromise;
  expect(updateResponse.status()).toBe(201);
  const updateBody = await updateResponse.json() as {
    data: {
      healthTransition: { from: string; to: string };
      sourceSnapshot: {
        schemaVersion: number;
        datasetVersion: string;
        project: { id: string; health: string; version: number };
        rollup: { projectId: string; totalIssues: number; completedIssues: number };
      };
    };
  };
  expect(updateBody.data).toMatchObject({
    healthTransition: { from: "on_track", to: "at_risk" },
    sourceSnapshot: {
      schemaVersion: 1,
      project: { id: "p1", health: "at_risk" },
      rollup: { projectId: "p1", totalIssues: 4, completedIssues: 1 },
    },
  });
  expect(updateBody.data.sourceSnapshot.datasetVersion).toMatch(/^[a-f0-9]{64}$/);

  await expect(page.getByRole("status")).toContainText("frozen source snapshot");
  await expect(page.getByText("Fresh", { exact: true })).toBeVisible();
  await expect(page.getByText(/Navigation delivery risk increased.*evidence [a-f0-9]{10}/)).toBeVisible();

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Next-generation navigation" })).toBeVisible();
  await expect(page.getByText("Fresh", { exact: true })).toBeVisible();
  await expect(page.getByText(/Navigation delivery risk increased.*evidence [a-f0-9]{10}/)).toBeVisible();
  await expect(page.getByLabel("Health")).toHaveValue("at_risk");
});

test("shows initiative progress source and direct project evidence drill-through", async ({ page }) => {
  const detailResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/initiatives/i1") && response.request().method() === "GET");
  await page.goto("/w/curve/initiatives?initiative=i1", { waitUntil: "domcontentloaded" });
  expect((await detailResponsePromise).ok()).toBe(true);

  await expect(page.getByRole("heading", { name: "Frictionless planning" })).toBeVisible();
  await expect(page.getByText("Derived from 2 projects")).toBeVisible();
  const evidenceLink = page.getByRole("link", { name: "Open project evidence" }).first();
  await expect(evidenceLink).toBeVisible();
  await evidenceLink.click();
  await expect(page).toHaveURL(/\/w\/curve\/roadmap\?project=/);
  await expect(page.getByText(/issues completed/)).toBeVisible();
});

test("project and initiative operating details have no serious accessibility violations", async ({ page }) => {
  for (const target of [
    { path: "/w/curve/roadmap?project=p1", heading: "Next-generation navigation" },
    { path: "/w/curve/initiatives?initiative=i1", heading: "Frictionless planning" },
  ]) {
    await page.goto(target.path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: target.heading })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    if (blocking.length) {
      throw new Error(blocking.map((violation) => `${violation.id}: ${violation.help} (${violation.nodes.length} nodes)`).join("\n"));
    }
  }
});
