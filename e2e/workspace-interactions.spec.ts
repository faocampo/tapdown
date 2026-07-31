import { expect, test } from "@playwright/test";

test("keeps issue drawers in browser history, restores focus, and exposes undo feedback", async ({ page }) => {
  await page.goto("/w/curve/issues", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Issues" })).toBeVisible();
  const row = page.locator(".issue-row").first();
  const issueButton = row.locator(".issue-title-button");
  await issueButton.focus();
  await issueButton.press("Enter");
  await expect(page).toHaveURL(/[?&]selected=issue-/);
  const drawer = page.locator(".detail-drawer");
  await expect(drawer).toBeVisible();

  await page.goBack();
  await expect(page).not.toHaveURL(/[?&]selected=/);
  await expect(drawer).toBeHidden();
  await expect(issueButton).toBeFocused();

  await page.goForward();
  await expect(page).toHaveURL(/[?&]selected=issue-/);
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Edit", exact: true }).click();
  const title = drawer.getByLabel("Title");
  const original = await title.inputValue();
  await title.fill(`${original} interaction proof`);
  await drawer.getByRole("button", { name: "Save changes" }).click();
  const undo = page.getByRole("button", { name: "Undo Issue updated" });
  await expect(undo).toBeVisible();
  const undoResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/actions/undo") && response.request().method() === "POST");
  await undo.click();
  const undoResponse = await undoResponsePromise;
  if (!undoResponse.ok()) throw new Error(`Undo returned ${undoResponse.status()}: ${await undoResponse.text()}`);
  await expect(page.getByRole("status")).toContainText("Change undone");

  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page).not.toHaveURL(/[?&]selected=/);
  await expect(issueButton).toBeFocused();
});

test("dashboard range control updates the URL and data labels", async ({ page }) => {
  const initialDashboardPromise = page.waitForResponse((response) => response.url().includes("/api/v1/dashboard?range=30") && response.request().method() === "GET");
  await page.goto("/w/curve/dashboard", { waitUntil: "domcontentloaded" });
  expect((await initialDashboardPromise).ok()).toBe(true);

  const rangeGroup = page.getByRole("group", { name: "Dashboard range" });
  await expect(rangeGroup).toBeVisible();

  const last7 = rangeGroup.getByRole("button", { name: "Last 7 days" });
  const last30 = rangeGroup.getByRole("button", { name: "Last 30 days" });
  const last90 = rangeGroup.getByRole("button", { name: "Last 90 days" });

  await expect(last30).toHaveAttribute("aria-pressed", "true");

  const responsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/dashboard?range=7") && response.request().method() === "GET");
  await last7.click();
  const response = await responsePromise;
  expect(response.ok()).toBe(true);

  await expect(page).toHaveURL(/[?&]range=7/);
  await expect(last7).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("group", { name: "Dashboard range" })).toContainText("Last 7 days");
  await expect(page.getByText(/Completed · last 7 days/)).toBeVisible();

  await last90.click();
  await expect(page).toHaveURL(/[?&]range=90/);
  await expect(page.getByText(/Completed · last 90 days/)).toBeVisible();
});

test.describe("date-only fields", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("keeps an edited issue due date on the selected calendar day after reload", async ({ page }) => {
    await page.goto("/w/curve/issues?selected=issue-3", { waitUntil: "domcontentloaded" });
    const drawer = page.locator(".detail-drawer");
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "Edit", exact: true }).click();
    await drawer.locator("input[type='date']").fill("2026-08-15");
    const saveResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/v1/actions") && response.request().method() === "POST");
    await drawer.getByRole("button", { name: "Save changes" }).click();
    expect((await saveResponsePromise).ok()).toBe(true);

    const dueDateProperty = drawer.locator(".property").filter({ hasText: "Due date" });
    await expect(dueDateProperty).toContainText("Aug 15");

    await page.reload({ waitUntil: "domcontentloaded" });
    const reloadedDrawer = page.locator(".detail-drawer");
    await expect(reloadedDrawer).toBeVisible();
    await expect(reloadedDrawer.locator(".property").filter({ hasText: "Due date" })).toContainText("Aug 15");
  });
});
