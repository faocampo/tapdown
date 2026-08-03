import { KanbanError } from "./policy";
import { percentile } from "./metrics";
import type { DailyThroughput, ForecastResult } from "./types";

function mulberry32(seed: number) {
  return () => {
    let value = seed += 0x6d2b79f5;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function resumableMulberry32(seed: number) {
  let state = seed;
  return {
    next() {
      let value = state += 0x6d2b79f5;
      value = Math.imul(value ^ value >>> 15, value | 1);
      value ^= value + Math.imul(value ^ value >>> 7, value | 61);
      return ((value ^ value >>> 14) >>> 0) / 4294967296;
    },
    state: () => state,
  };
}

function quantiles(values: number[]) {
  return { p50: percentile(values, 0.5)!, p70: percentile(values, 0.7)!, p85: percentile(values, 0.85)!, p95: percentile(values, 0.95)! };
}

export const MAX_FORECAST_OPERATIONS = 2_000_000;
/** Requests above this budget are handed to the worker so the web process stays responsive. */
export const MAX_SYNCHRONOUS_FORECAST_OPERATIONS = 250_000;

export function estimateForecastOperations(input: {
  mode: "items_by_date" | "date_for_items";
  simulations: number;
  horizonDays?: number;
  itemCount?: number;
}) {
  const days = input.mode === "items_by_date"
    ? input.horizonDays ?? 0
    : Math.min(3_650, Math.max(1, input.itemCount ?? 0));
  return input.simulations * days;
}

function assertForecastBudget(operations: number) {
  if (operations > MAX_FORECAST_OPERATIONS) throw new KanbanError("RATE_LIMITED", "The requested forecast exceeds the compute budget. Reduce the horizon, item count, or simulation count.", { operations, maximum: MAX_FORECAST_OPERATIONS });
}

export function forecastItemsByDate(input: { history: DailyThroughput[]; horizonDays: number; simulations?: number; seed?: number; now?: Date }): ForecastResult {
  const { history, horizonDays, simulations = 10_000, seed = 42, now = new Date() } = input;
  if (history.length < 20) throw new KanbanError("INSUFFICIENT_FLOW_HISTORY", "At least 20 daily throughput observations are required.", { sampleSize: history.length, minimum: 20 });
  assertForecastBudget(simulations * horizonDays);
  const random = mulberry32(seed); const samples = history.map((day) => day.delivered); const outcomes: number[] = [];
  for (let simulation = 0; simulation < simulations; simulation++) {
    let total = 0;
    for (let day = 0; day < horizonDays; day++) total += samples[Math.floor(random() * samples.length)];
    outcomes.push(total);
  }
  return { mode: "items_by_date", sampleSize: history.length, simulations, historyDays: history.length, percentiles: quantiles(outcomes), generatedAt: now.toISOString(), seed };
}

export function forecastDateForItems(input: { history: DailyThroughput[]; itemCount: number; simulations?: number; seed?: number; now?: Date }): ForecastResult {
  const { history, itemCount, simulations = 10_000, seed = 42, now = new Date() } = input;
  if (history.length < 20) throw new KanbanError("INSUFFICIENT_FLOW_HISTORY", "At least 20 daily throughput observations are required.", { sampleSize: history.length, minimum: 20 });
  const random = mulberry32(seed); const samples = history.map((day) => day.delivered); const outcomes: number[] = [];
  const averageThroughput = samples.reduce((sum, value) => sum + value, 0) / Math.max(1, samples.length);
  const estimatedDays = Math.min(3_650, Math.max(1, Math.ceil(itemCount / Math.max(1, averageThroughput))));
  assertForecastBudget(simulations * estimatedDays);
  for (let simulation = 0; simulation < simulations; simulation++) {
    let delivered = 0; let days = 0;
    while (delivered < itemCount && days < 3_650) { delivered += samples[Math.floor(random() * samples.length)]; days++; }
    outcomes.push(days);
  }
  const dateForDays = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const values = quantiles(outcomes);
  return { mode: "date_for_items", sampleSize: history.length, simulations, historyDays: history.length, percentiles: { p50: dateForDays(values.p50), p70: dateForDays(values.p70), p85: dateForDays(values.p85), p95: dateForDays(values.p95) }, generatedAt: now.toISOString(), seed };
}

export function deterministicForecast(input: {
  history: DailyThroughput[];
  mode: "items_by_date" | "date_for_items";
  horizonDays?: number;
  itemCount?: number;
  simulations?: number;
  seed?: number;
  now?: Date;
}) {
  if (input.mode === "items_by_date") {
    if (!input.horizonDays) throw new KanbanError("INSUFFICIENT_FLOW_HISTORY", "A positive forecast horizon is required.");
    return forecastItemsByDate({ ...input, horizonDays: input.horizonDays });
  }
  if (!input.itemCount) throw new KanbanError("INSUFFICIENT_FLOW_HISTORY", "A positive item count is required.");
  return forecastDateForItems({ ...input, itemCount: input.itemCount });
}

export type ForecastCheckpoint = {
  simulation: number;
  outcomes: number[];
  randomState: number;
  operations: number;
};

export class ForecastCancelledError extends Error {
  readonly code = "JOB_CANCELLED";

  constructor() {
    super("Forecast execution was cancelled.");
    this.name = "ForecastCancelledError";
  }
}

/**
 * Worker-oriented deterministic forecast with exact operation accounting,
 * resumable checkpoints, and cooperative cancellation.
 */
export async function deterministicForecastWithBudget(
  input: {
    history: DailyThroughput[];
    mode: "items_by_date" | "date_for_items";
    horizonDays?: number;
    itemCount?: number;
    simulations?: number;
    seed?: number;
    now?: Date;
  },
  controls: {
    operationBudget: number;
    checkpoint?: ForecastCheckpoint;
    checkpointEvery?: number;
    isCancelled?: () => Promise<boolean>;
    onCheckpoint?: (checkpoint: ForecastCheckpoint) => Promise<void>;
  },
) {
  const simulations = input.simulations ?? 10_000;
  const seed = input.seed ?? 42;
  const now = input.now ?? new Date();
  if (input.history.length < 20) throw new KanbanError("INSUFFICIENT_FLOW_HISTORY", "At least 20 daily throughput observations are required.", { sampleSize: input.history.length, minimum: 20 });
  if (input.mode === "items_by_date" && !input.horizonDays) throw new KanbanError("VALIDATION_FAILED", "A positive forecast horizon is required.");
  if (input.mode === "date_for_items" && !input.itemCount) throw new KanbanError("VALIDATION_FAILED", "A positive item count is required.");
  const checkpointEvery = Math.max(1, controls.checkpointEvery ?? 100);
  const previous = controls.checkpoint;
  if (previous && (previous.simulation < 0 || previous.simulation > simulations || previous.outcomes.length !== previous.simulation || previous.operations < 0)) {
    throw new KanbanError("VALIDATION_FAILED", "The forecast checkpoint is invalid.");
  }
  const random = resumableMulberry32(previous?.randomState ?? seed);
  const outcomes = [...(previous?.outcomes ?? [])];
  let operations = previous?.operations ?? 0;
  const samples = input.history.map((day) => day.delivered);

  const consume = () => {
    operations += 1;
    if (operations > controls.operationBudget) {
      throw new KanbanError("RATE_LIMITED", "The forecast worker operation budget was exceeded.", { operations, maximum: controls.operationBudget });
    }
    return samples[Math.floor(random.next() * samples.length)]!;
  };

  for (let simulation = previous?.simulation ?? 0; simulation < simulations; simulation += 1) {
    if (input.mode === "items_by_date") {
      let total = 0;
      for (let day = 0; day < input.horizonDays!; day += 1) total += consume();
      outcomes.push(total);
    } else {
      let delivered = 0;
      let days = 0;
      while (delivered < input.itemCount! && days < 3_650) {
        delivered += consume();
        days += 1;
      }
      outcomes.push(days);
    }
    const completedSimulations = simulation + 1;
    if (completedSimulations % checkpointEvery === 0 || completedSimulations === simulations) {
      if (await controls.isCancelled?.()) throw new ForecastCancelledError();
      await controls.onCheckpoint?.({
        simulation: completedSimulations,
        outcomes: [...outcomes],
        randomState: random.state(),
        operations,
      });
    }
  }

  const values = quantiles(outcomes);
  const result: ForecastResult = input.mode === "items_by_date"
    ? {
      mode: "items_by_date",
      sampleSize: input.history.length,
      simulations,
      historyDays: input.history.length,
      percentiles: values,
      generatedAt: now.toISOString(),
      seed,
    }
    : {
      mode: "date_for_items",
      sampleSize: input.history.length,
      simulations,
      historyDays: input.history.length,
      percentiles: {
        p50: new Date(now.getTime() + values.p50 * 86_400_000).toISOString().slice(0, 10),
        p70: new Date(now.getTime() + values.p70 * 86_400_000).toISOString().slice(0, 10),
        p85: new Date(now.getTime() + values.p85 * 86_400_000).toISOString().slice(0, 10),
        p95: new Date(now.getTime() + values.p95 * 86_400_000).toISOString().slice(0, 10),
      },
      generatedAt: now.toISOString(),
      seed,
    };
  return {
    result,
    checkpoint: {
      simulation: simulations,
      outcomes,
      randomState: random.state(),
      operations,
    } satisfies ForecastCheckpoint,
  };
}
