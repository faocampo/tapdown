import { expect, test } from "@playwright/test";

test("runs primary workspace hotkeys outside text entry and suppresses them while typing", async ({ page }) => {
  const bootstrapResponsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/bootstrap?") && response.request().method() === "GET");
  await page.goto("/w/curve/roadmap", { waitUntil: "domcontentloaded" });
  const bootstrapResponse = await bootstrapResponsePromise;
  expect(bootstrapResponse.ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "Roadmap" })).toBeVisible();

  await page.keyboard.press("c");
  const createDialog = page.getByRole("dialog", { name: "Create a new issue" });
  await expect(createDialog).toBeVisible();
  const title = createDialog.getByRole("textbox", { name: "Issue title" });
  await title.pressSequentially("c/gr?");
  await expect(title).toHaveValue("c/gr?");
  await expect(page).toHaveURL(/\/w\/curve\/roadmap/);
  await createDialog.getByRole("button", { name: "Close" }).click();

  await page.keyboard.press("/");
  const searchDialog = page.getByRole("dialog", { name: "Search workspace and actions" });
  await expect(searchDialog).toBeVisible();
  const search = searchDialog.getByRole("textbox", { name: "Search" });
  await search.pressSequentially("c?gri/");
  await expect(search).toHaveValue("c?gri/");
  await expect(page).toHaveURL(/\/w\/curve\/roadmap/);
  await page.keyboard.press("Escape");

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.getByRole("button", { name: "Close keyboard shortcuts" }).click();

  await page.keyboard.press("g");
  await page.getByRole("button", { name: "Search workspace and actions" }).click();
  await expect(searchDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(/\/w\/curve\/roadmap/);

  await page.keyboard.press("g");
  await page.keyboard.press("i");
  await expect(page).toHaveURL(/\/w\/curve\/issues/);

  await page.keyboard.press("g");
  await page.keyboard.press("r");
  await expect(page).toHaveURL(/\/w\/curve\/roadmap/);
});
