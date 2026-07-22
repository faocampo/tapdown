import { describe, expect, it } from "vitest";
import { FixedWindowRateLimiter } from "./rate-limit";

describe("FixedWindowRateLimiter", () => {
  it("enforces a bounded window and resets deterministically", () => {
    const limiter = new FixedWindowRateLimiter(2, 60_000);
    expect(limiter.consume("actor", 0).allowed).toBe(true);
    expect(limiter.consume("actor", 1).allowed).toBe(true);
    expect(limiter.consume("actor", 2).allowed).toBe(false);
    expect(limiter.consume("actor", 60_000).allowed).toBe(true);
  });
});
