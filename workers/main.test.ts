import { describe, expect, it } from "vitest";
import { requestWorkerShutdown, runWorkerLoop } from "./main";

describe("worker loop", () => {
  it("polls and stops when shutdown is requested", async () => {
    let polls = 0;
    let heartbeats = 0;
    await runWorkerLoop({
      poll: async () => { polls += 1; requestWorkerShutdown(); return 1; },
      wait: async () => undefined,
      heartbeat: () => { heartbeats += 1; },
    });
    expect(polls).toBe(1);
    expect(heartbeats).toBe(1);
  });
});
