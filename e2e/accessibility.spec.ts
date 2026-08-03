import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const primaryRoutes = [
  { path: "/w/curve/my-work", heading: "Good morning" },
  { path: "/w/curve/issues", heading: "Issues" },
  { path: "/w/curve/roadmap", heading: "Roadmap" },
  { path: "/w/curve/flow", heading: "Kanban flow" },
] as const;

for (const route of primaryRoutes) {
  test(`${route.path} has no serious or critical axe violations`, async ({ page }) => {
    const bootstrapResponsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/bootstrap?") && response.request().method() === "GET");
    await page.goto(route.path, { waitUntil: "domcontentloaded" });
    const bootstrapResponse = await bootstrapResponsePromise;
    expect(bootstrapResponse.ok()).toBe(true);
    await expect(page.getByRole("heading", { name: new RegExp(route.heading, "i") }).first()).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const blocking = results.violations.filter((violation) => violation.impact === "serious" || violation.impact === "critical");
    if (blocking.length) {
      throw new Error(blocking.map((violation) => [
        `${violation.id}: ${violation.help} (${violation.nodes.length} nodes)`,
        ...violation.nodes.map((node) => `  ${node.target.join(" > ")}: ${node.failureSummary ?? "failed"}`),
      ].join("\n")).join("\n"));
    }
  });
}

test("primary task controls expose named keyboard and dialog semantics", async ({ page }) => {
  const bootstrapResponsePromise = page.waitForResponse((response) => response.url().includes("/api/v1/bootstrap?") && response.request().method() === "GET");
  await page.goto("/w/curve/my-work", { waitUntil: "domcontentloaded" });
  const bootstrapResponse = await bootstrapResponsePromise;
  expect(bootstrapResponse.ok()).toBe(true);
  const search = page.getByRole("button", { name: "Search workspace and actions" });
  const create = page.getByRole("button", { name: /New issue/ });
  await expect(search).toHaveAttribute("aria-keyshortcuts", "Meta+K Control+K /");
  await expect(create).toHaveAttribute("aria-keyshortcuts", "C");
  await search.click();
  const searchDialog = page.getByRole("dialog", { name: "Search workspace and actions" });
  await expect(searchDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(searchDialog).toBeHidden();

  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await expect(help).toContainText("Workspace commands are inactive while you are typing");
  await expect(help.getByRole("button", { name: "Close keyboard shortcuts" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  await page.keyboard.press("c");
  const createDialog = page.getByRole("dialog", { name: "Create a new issue" });
  const title = createDialog.getByRole("textbox", { name: "Issue title" });
  await expect(title).toBeFocused();
  await title.pressSequentially("c/gr?");
  await expect(title).toHaveValue("c/gr?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeHidden();
});
