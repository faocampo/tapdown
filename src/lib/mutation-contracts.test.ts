import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const applicationRoot = join(process.cwd(), "src", "app");
const mutationHandler = /export async function (POST|PATCH|PUT|DELETE)\b/;
const idempotencyBoundary = /idempotencyKey|Idempotency-Key|idempotency-key/;
const intentionalExemptions = new Map([
  ["api/v1/ai/proposals/route.ts", "The proposal endpoint computes a read-only preview."],
  ["api/webhooks/gitlab/route.ts", "Provider event IDs are the persisted webhook idempotency boundary."],
  ["api/webhooks/slack/route.ts", "Provider event IDs are the persisted webhook idempotency boundary."],
  ["auth/password/route.ts", "Password sign-in issues a new authentication session."],
]);

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? routeFiles(path) : entry.name === "route.ts" ? [path] : [];
  });
}

describe("consequential mutation contracts", () => {
  it("requires an idempotency boundary for every persisted application mutation", () => {
    const missing = routeFiles(applicationRoot).flatMap((path) => {
      const source = readFileSync(path, "utf8");
      const route = relative(applicationRoot, path);
      if (!mutationHandler.test(source) || idempotencyBoundary.test(source) || intentionalExemptions.has(route)) return [];
      return [route];
    });
    expect(missing).toEqual([]);
  });

  it("keeps every exemption explicit and present", () => {
    for (const [route, reason] of intentionalExemptions) {
      const source = readFileSync(join(applicationRoot, route), "utf8");
      expect(reason.length).toBeGreaterThan(20);
      expect(source).toMatch(mutationHandler);
    }
  });
});
