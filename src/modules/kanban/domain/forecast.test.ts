import { describe, expect, it } from "vitest";
import { deterministicForecastWithBudget, estimateForecastOperations, forecastDateForItems, forecastItemsByDate, MAX_SYNCHRONOUS_FORECAST_OPERATIONS } from "./forecast";

const history = Array.from({ length: 30 }, (_, index) => ({ date: `2026-06-${String(index + 1).padStart(2, "0")}`, delivered: index % 3 }));

describe("probabilistic forecasting", () => {
  it("is deterministic for a stable dataset and seed", () => {
    const first = forecastItemsByDate({ history, horizonDays: 10, simulations: 500, seed: 7, now: new Date("2026-07-21T00:00:00Z") });
    const second = forecastItemsByDate({ history, horizonDays: 10, simulations: 500, seed: 7, now: new Date("2026-07-21T00:00:00Z") });
    expect(first).toEqual(second);
  });
  it("returns percentile dates for target-item forecasts", () => expect(forecastDateForItems({ history, itemCount: 10, simulations: 500, seed: 8, now: new Date("2026-07-21T00:00:00Z") }).percentiles.p85).toMatch(/^2026-/));
  it("rejects insufficient history", () => expect(() => forecastItemsByDate({ history: history.slice(0, 10), horizonDays: 10 })).toThrowError(expect.objectContaining({ code: "INSUFFICIENT_FLOW_HISTORY" })));
  it("rejects forecasts that exceed the worker compute budget", () => expect(() => forecastItemsByDate({ history, horizonDays: 365, simulations: 10_000 })).toThrowError(expect.objectContaining({ code: "RATE_LIMITED" })));
  it("estimates worker routing cost for both forecast modes", () => {
    expect(estimateForecastOperations({ mode: "items_by_date", simulations: 10_000, horizonDays: 30 })).toBe(300_000);
    expect(estimateForecastOperations({ mode: "date_for_items", simulations: 10_000, itemCount: 20 })).toBe(200_000);
    expect(MAX_SYNCHRONOUS_FORECAST_OPERATIONS).toBeLessThan(2_000_000);
  });

  it("resumes from a deterministic checkpoint without changing the result", async () => {
    let checkpoint;
    await expect(deterministicForecastWithBudget(
      { history, mode: "items_by_date", horizonDays: 10, simulations: 200, seed: 7, now: new Date("2026-07-21T00:00:00Z") },
      {
        operationBudget: 2_000,
        checkpointEvery: 100,
        onCheckpoint: async (value) => {
          checkpoint = value;
          if (value.simulation === 100) throw new Error("worker interrupted");
        },
      },
    )).rejects.toThrow("worker interrupted");
    const resumed = await deterministicForecastWithBudget(
      { history, mode: "items_by_date", horizonDays: 10, simulations: 200, seed: 7, now: new Date("2026-07-21T00:00:00Z") },
      { operationBudget: 2_000, checkpoint, checkpointEvery: 100 },
    );
    const uninterrupted = await deterministicForecastWithBudget(
      { history, mode: "items_by_date", horizonDays: 10, simulations: 200, seed: 7, now: new Date("2026-07-21T00:00:00Z") },
      { operationBudget: 2_000 },
    );
    expect(resumed.result).toEqual(uninterrupted.result);
    expect(resumed.checkpoint.operations).toBe(2_000);
  });

  it("checks exact worker operations and cooperative cancellation", async () => {
    await expect(deterministicForecastWithBudget(
      { history, mode: "items_by_date", horizonDays: 10, simulations: 100 },
      { operationBudget: 999 },
    )).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(deterministicForecastWithBudget(
      { history, mode: "items_by_date", horizonDays: 10, simulations: 100 },
      { operationBudget: 1_000, checkpointEvery: 10, isCancelled: async () => true },
    )).rejects.toMatchObject({ code: "JOB_CANCELLED" });
  });
});
