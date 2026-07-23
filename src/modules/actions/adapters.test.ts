import { describe, expect, it, vi } from "vitest";
vi.mock("./registry", () => ({ executeAction: vi.fn() }));
import { executeAction } from "./registry";
import { executeCanonicalAction } from "./adapters";

describe("canonical action adapter", () => {
  it("preserves one action identity, input, and scoped context for every transport", async () => {
    const context = { actor: { userId: "u", workspaceId: "w", role: "member" as const, teamIds: ["t"] }, resource: { workspaceId: "w", teamId: "t", id: "i" }, requestId: "r", idempotencyKey: "k" };
    vi.mocked(executeAction).mockResolvedValue({ applied: true });
    await expect(executeCanonicalAction("issue.transition", { issueId: "i" }, context)).resolves.toEqual({ applied: true });
    expect(executeAction).toHaveBeenCalledWith("issue.transition", { issueId: "i" }, context);
  });
});
