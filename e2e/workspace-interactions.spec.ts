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
