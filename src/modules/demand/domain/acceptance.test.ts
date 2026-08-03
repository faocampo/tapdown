import { describe, expect, it } from "vitest";
import { assertPreCommitmentState, selectAcceptanceState } from "./acceptance";

const states = [
  { id: "backlog", position: 0, category: "backlog" as const },
  { id: "ready", position: 1, category: "unstarted" as const },
  { id: "doing", position: 2, category: "started" as const },
  { id: "done", position: 3, category: "completed" as const },
];

describe("demand acceptance workflow", () => {
  it("selects the earliest queue state before commitment", () => {
    expect(selectAcceptanceState(states, "doing").id).toBe("backlog");
  });

  it("rejects workflows without a valid pre-commitment state", () => {
    expect(() => selectAcceptanceState(states.slice(2), "doing")).toThrow("no pre-commitment state");
    expect(() => selectAcceptanceState(states, "missing")).toThrow("commitment state is unavailable");
  });

  it("prevents acceptance from linking committed work", () => {
    expect(assertPreCommitmentState(states, "ready", "doing").id).toBe("ready");
    expect(() => assertPreCommitmentState(states, "doing", "doing")).toThrow("pre-commitment work");
  });
});
