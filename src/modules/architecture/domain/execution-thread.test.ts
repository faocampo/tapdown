import { describe, expect, it } from "vitest";
import { analyzeExecutionThread } from "./execution-thread";
import { executionTraceQuerySchema } from "../application/schemas";
describe("execution thread analysis", () => {
  it("detects retries and missing correlation evidence", () => {
    const result = analyzeExecutionThread([{ spanId: "s1", operation: "worker", kind: "consumer", startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", status: "error", retryNumber: 3 }]);
    expect(result.findings.map((finding) => finding.code)).toEqual(expect.arrayContaining(["RETRY_STORM", "MISSING_CORRELATION"]));
  });
  it("validates trace queries and applies a bounded default", () => {
    expect(executionTraceQuerySchema.parse({ correlationId: "request-123" })).toEqual({ correlationId: "request-123", limit: 20 });
    expect(() => executionTraceQuerySchema.parse({ correlationId: "request-123", traceId: "00000000-0000-0000-0000-000000000001" })).toThrow();
  });
});
