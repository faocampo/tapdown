import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getDbTelemetry,
  queryHash,
  recordDbQuery,
  recordPoolSnapshot,
  resetDbTelemetryForTests,
  startDbTelemetryReporter,
  withTransactionRetry,
} from "./observability";

describe("database observability", () => {
  afterEach(() => {
    resetDbTelemetryForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("records bounded query histograms and slow-query hashes without retaining SQL text", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sql = "select secret_value from private_table";
    recordDbQuery(5, 250, queryHash(sql));
    recordDbQuery(12, 250, queryHash(sql));
    recordDbQuery(6_000, 250, queryHash(sql));
    const telemetry = getDbTelemetry();
    expect(telemetry.queries).toMatchObject({
      count: 3,
      totalDurationMs: 6_017,
      maximumDurationMs: 6_000,
      slowCount: 1,
      latencyBuckets: { le_5: 1, le_10: 1, le_25: 2, le_5000: 2, gt_5000: 1 },
    });
    expect(warning).toHaveBeenCalledOnce();
    expect(warning.mock.calls[0]?.[0]).toContain(queryHash(sql));
    expect(JSON.stringify(telemetry)).not.toContain(sql);
    expect(String(warning.mock.calls[0]?.[0])).not.toContain(sql);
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

  it("records pool pressure and logs saturation transitions once", () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    recordPoolSnapshot({ total: 9, idle: 0, waiting: 2, max: 10 }, { saturationThresholdPercent: 90, nowMs: 1_000 });
    recordPoolSnapshot({ total: 10, idle: 0, waiting: 3, max: 10 }, { saturationThresholdPercent: 90, nowMs: 2_000 });
    expect(getDbTelemetry(2_500).pool).toMatchObject({
      active: 10,
      utilizationPercent: 100,
      saturated: true,
      peakTotal: 10,
      peakWaiting: 3,
      saturationCount: 1,
      saturationDurationMs: 1_500,
    });
    recordPoolSnapshot({ total: 10, idle: 4, waiting: 0, max: 10 }, { saturationThresholdPercent: 90, nowMs: 3_000 });
    expect(getDbTelemetry(4_000).pool).toMatchObject({
      active: 6,
      utilizationPercent: 60,
      saturated: false,
      saturationCount: 1,
      saturationDurationMs: 2_000,
    });
    expect(warning).toHaveBeenCalledOnce();
    expect(info).toHaveBeenCalledOnce();
    expect(warning.mock.calls[0]?.[0]).toContain('"event":"db_pool_saturated"');
    expect(info.mock.calls[0]?.[0]).toContain('"event":"db_pool_recovered"');
  });

  it("runs one periodic aggregate reporter and stops it idempotently", () => {
    vi.useFakeTimers();
    expect(() => startDbTelemetryReporter({ role: "worker", intervalMs: 999 })).toThrow(RangeError);
    const payloads: string[] = [];
    const samplePool = vi.fn();
    const stop = startDbTelemetryReporter({
      role: "worker",
      intervalMs: 1_000,
      samplePool,
      logger: (payload) => payloads.push(payload),
    });
    expect(startDbTelemetryReporter({ role: "worker", intervalMs: 1_000 })).toBe(stop);
    expect(payloads).toHaveLength(1);
    vi.advanceTimersByTime(2_000);
    expect(payloads).toHaveLength(3);
    expect(samplePool).toHaveBeenCalledTimes(3);
    expect(JSON.parse(payloads[0]!)).toMatchObject({ event: "db_telemetry", role: "worker" });
    stop();
    stop();
    vi.advanceTimersByTime(2_000);
    expect(payloads).toHaveLength(3);
  });
});
