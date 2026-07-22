import { describe, expect, it } from "vitest";
import { requestWorkerShutdown, runWorkerLoop } from "./main";

describe("worker loop", () => {
  it("polls and stops when shutdown is requested", async () => {
    let polls = 0;
    await runWorkerLoop({
      poll: async () => { polls += 1; requestWorkerShutdown(); return 1; },
      wait: async () => undefined,
    });
    expect(polls).toBe(1);
  });
});
