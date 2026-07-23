import { afterEach, describe, expect, it, vi } from "vitest";
import { getDbTelemetry, recordDbQuery, resetDbTelemetryForTests, withTransactionRetry } from "./observability";

describe("database observability", () => {
  afterEach(() => {
    resetDbTelemetryForTests();
    vi.restoreAllMocks();
  });

  it("records query duration and slow-query count without storing SQL text", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    recordDbQuery(12, 10, "query-hash");
    expect(getDbTelemetry().queries).toMatchObject({ count: 1, totalDurationMs: 12, averageDurationMs: 12, slowCount: 1 });
  });

  it("retries serialization failures and records the retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let calls = 0;
    const result = await withTransactionRetry(async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("serialization failure"), { code: "P2034" });
      return "committed";
    }, "test.transaction", 1);
    expect(result).toBe("committed");
    expect(calls).toBe(2);
    expect(getDbTelemetry().transactions.retryCount).toBe(1);
  });
});
