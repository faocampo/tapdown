import { describe, expect, it } from "vitest";
import {
  cadenceSchema,
  cadenceUpdateSchema,
  experimentSchema,
  experimentUpdateSchema,
  flowMetricsQuerySchema,
  flowMetricsResponseSchema,
  reviewStartSchema,
} from "./schemas";

describe("Kanban request bounds", () => {
  it("requires an explicit team when starting a review", () => {
    expect(reviewStartSchema.safeParse({}).success).toBe(false);
    expect(reviewStartSchema.parse({ teamId: "team-a" })).toEqual({ teamId: "team-a" });
  });

  it("bounds cadence collections and requires an actual update", () => {
    const base = {
      type: "team_kanban",
      title: "Daily flow",
      frequency: "daily",
      nextReviewAt: "2026-07-30T12:00:00.000Z",
      facilitatorId: "user-a",
      requiredMetrics: [],
      agenda: [],
      participants: [],
      reminderLeadSeconds: 3600,
    };
    expect(cadenceSchema.safeParse({ ...base, agenda: Array.from({ length: 51 }, () => "item") }).success).toBe(false);
    expect(cadenceUpdateSchema.safeParse({ id: "cadence-a" }).success).toBe(false);
  });

  it("bounds experiments and accepts only governed update states", () => {
    const base = {
      workflowId: "workflow-a",
      title: "Reduce queue age",
      problem: "Queue age is increasing.",
      hypothesis: "A smaller WIP limit will reduce age.",
      baseline: { p85: 8 },
      target: { p85: 6 },
      ownerId: "user-a",
      reviewAt: "2026-08-30T12:00:00.000Z",
    };
    expect(experimentSchema.safeParse({ ...base, problem: "x".repeat(10_001) }).success).toBe(false);
    expect(experimentUpdateSchema.safeParse({ id: "experiment-a", status: "deleted" }).success).toBe(false);
    expect(experimentUpdateSchema.safeParse({ id: "experiment-a", status: "running" }).success).toBe(true);
  });

  it("rejects metric windows larger than one year", () => {
    expect(flowMetricsQuerySchema.safeParse({
      from: "2025-01-01T00:00:00.000Z",
      to: "2026-07-01T00:00:00.000Z",
    }).success).toBe(false);
  });

  it("requires evidence and exclusion metadata on flow metric responses", () => {
    const metadata = {
      datasetVersion: "a".repeat(64),
      generatedAt: "2026-07-23T12:00:00.000Z",
      sourceWatermark: "2026-07-23T11:59:00.000Z",
      dataQuality: { exact: 3, estimated: 1, unavailable: 0 },
      exclusions: {
        estimatedHistory: 1,
        unavailableHistory: 0,
        cancelledRuns: 2,
        cycleTimePolicy: "Exact delivered runs only.",
        forecastPolicy: "Exact completed observations only.",
      },
    };
    expect(flowMetricsResponseSchema.safeParse(metadata).success).toBe(true);
    expect(flowMetricsResponseSchema.safeParse({ ...metadata, sourceWatermark: undefined }).success).toBe(false);
    expect(flowMetricsResponseSchema.safeParse({ ...metadata, exclusions: undefined }).success).toBe(false);
  });
});
