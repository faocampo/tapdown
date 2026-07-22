import { describe, expect, it } from "vitest";
import { analyzeExecutionThread } from "./execution-thread";
describe("execution thread analysis", () => {
  it("detects retries and missing correlation evidence", () => {
    const result = analyzeExecutionThread([{ spanId: "s1", operation: "worker", kind: "consumer", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", status: "error", retryNumber: 3 }]);
    expect(result.findings.map((finding) => finding.code)).toEqual(expect.arrayContaining(["RETRY_STORM", "MISSING_CORRELATION"]));
  });
});
