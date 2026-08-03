import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" });

test("shows privacy-safe project context, exports the same scope, and reviews a deterministic theme", async ({ page }) => {
  const bootstrapResponsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/bootstrap?") && response.request().method() === "GET");
  await page.goto("/w/curve/roadmap?project=p1", { waitUntil: "domcontentloaded" });
  expect((await bootstrapResponsePromise).ok()).toBe(true);
  const context = page.getByRole("region", { name: "Project customer context" });
  await expect(context).toBeVisible();
  await expect(context).toContainText("Show what changed before asking our teams to adopt the new navigation.");
  await expect(page.getByText("Restricted commercial terms must stay in the evidence ledger.")).toHaveCount(0);

  const exportResponse = await page.request.get("/api/v1/customer-insights/export?projectId=p1&includeInternal=true");
  expect(exportResponse.ok()).toBe(true);
  expect(exportResponse.headers()["x-customer-insight-total"]).toBe("1");
  const csv = await exportResponse.text();
  expect(csv).toContain("Show what changed before asking our teams to adopt the new navigation.");
  expect(csv).not.toContain("Restricted commercial terms must stay in the evidence ledger.");

  await page.goto("/w/curve/evidence", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Customer evidence" })).toBeVisible();
  await page.getByRole("button", { name: "Generate themes" }).first().click();
  const themeReview = page.getByRole("region", { name: "Theme review" });
  await expect(themeReview).toContainText("Navigation Clarity");
  await themeReview.getByRole("button", { name: "Accept" }).click();
  const reviewDialog = page.getByRole("dialog", { name: "Accept theme" });
  await reviewDialog.getByRole("textbox", { name: "Review reason" }).fill("Verified against the retained interview quote and project context.");
  const themeReviewResponse = page.waitForResponse((response) => response.url().includes("/api/v1/customer-insights/") && response.request().method() === "PATCH");
  await reviewDialog.getByRole("button", { name: "Record decision" }).click();
  expect((await themeReviewResponse).ok()).toBe(true);
  await expect(reviewDialog).toBeHidden();

  await page.goto("/w/curve/roadmap?project=p1", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("region", { name: "Project customer context" })).toContainText("Navigation Clarity");
});

test("drills into typed evidence and shows approved context beside an authorized saved view", async ({ page, request }) => {
  const viewResponse = await request.post("/api/v1/views", {
    headers: { "idempotency-key": crypto.randomUUID() },
    data: {
      name: "Customer evidence context",
      entityType: "issue",
      visibility: "team",
      teamId: "team-web",
      definition: {
        version: 1,
        entity: "issue",
        scope: { workspaceId: "workspace-curve", teamId: "team-web" },
        predicates: [{ field: "priority", operator: "eq", value: "high" }],
        sort: [{ field: "title", direction: "asc" }],
        layout: "list",
        visibleFields: [],
        density: "comfortable",
      },
    },
  });
  expect(viewResponse.ok()).toBe(true);
  const view = (await viewResponse.json() as { data: { id: string } }).data;

  const evidenceResponse = await request.post("/api/v1/customer-evidence", {
    headers: { "idempotency-key": crypto.randomUUID() },
    data: {
      kind: "saved_view_context",
      quote: "Keep the highest-risk navigation work visible in one saved view.",
      sourceSystem: "customer_interview",
      sourceExternalId: "saved-view-context-1",
      sensitivity: "customer_approved",
      extractorVersion: "human-v1",
      inputReferences: ["interview:saved-view-context-1"],
      confidence: 94,
      links: [{ targetType: "saved_view", targetId: view.id }],
    },
  });
  expect(evidenceResponse.ok()).toBe(true);
  const evidence = (await evidenceResponse.json() as { data: { id: string } }).data;
  const reviewResponse = await request.patch(`/api/v1/customer-evidence/${evidence.id}`, {
    headers: { "idempotency-key": crypto.randomUUID() },
    data: { decision: "accepted", reason: "Verified against the interview transcript." },
  });
  expect(reviewResponse.ok()).toBe(true);

  await page.goto(`/w/curve/issues?view=${view.id}`, { waitUntil: "domcontentloaded" });
  const savedViewContext = page.getByRole("region", { name: "Saved-view customer context" });
  await expect(savedViewContext).toContainText("Keep the highest-risk navigation work visible in one saved view.");
  await savedViewContext.getByRole("link", { name: "Open evidence" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/curve/evidence\\?evidence=${evidence.id}`));
  await expect(page.locator(`#customer-evidence-${evidence.id}`)).toHaveAttribute("aria-current", "true");
  await expect(page.locator(`#customer-evidence-${evidence.id}`)).toContainText("Verified against the interview transcript.");
});

test("customer evidence and contextual project surfaces have no serious or critical accessibility violations", async ({ page }) => {
  for (const path of ["/w/curve/evidence", "/w/curve/roadmap?project=p1"]) {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("main")).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    expect(blocking, blocking.map((violation) => `${violation.id}: ${violation.help}`).join("\n")).toEqual([]);
  }
});
