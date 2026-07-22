import { describe, expect, it } from "vitest";
import { isValidAgentRunTransition } from "./runtime";

describe("agent run state machine", () => {
  it("requires provisioning before execution", () => {
    expect(isValidAgentRunTransition("queued", "provisioning")).toBe(true);
    expect(isValidAgentRunTransition("queued", "running")).toBe(false);
  });
  it("does not reopen terminal runs", () => {
    expect(isValidAgentRunTransition("completed", "running")).toBe(false);
    expect(isValidAgentRunTransition("awaiting_approval", "running")).toBe(true);
  });
});
