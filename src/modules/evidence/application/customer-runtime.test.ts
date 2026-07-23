import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { workRuntime } from "@/modules/work/application/runtime";
import {
  aggregateCustomerThemes,
  exportCustomerInsightsCsv,
  queryCustomerInsights,
  reviewCustomerTheme,
} from "./customer-insights-runtime";
import {
  createEvidence,
  demoCustomerEvidenceStore,
  listEvidence,
  reviewEvidence,
} from "./customer-runtime";
import {
  customerInsightAggregationSchema,
  customerInsightQuerySchema,
  customerSchema,
  evidenceLinkInputSchema,
  evidenceSchema,
  opportunityReviewSchema,
} from "./customer-schemas";

const priorPersistenceMode = process.env.KANBAN_PERSISTENCE_MODE;
process.env.KANBAN_PERSISTENCE_MODE = "demo";

const manager: TransitionActor = {
  userId: "u1",
  workspaceId: "workspace-curve",
  role: "manager",
  teamIds: ["team-web", "team-platform"],
};
const member: TransitionActor = { ...manager, userId: "u2", role: "member" };
const baseline = structuredClone(demoCustomerEvidenceStore);

beforeEach(() => {
  demoCustomerEvidenceStore.customers.splice(0, Infinity, ...structuredClone(baseline.customers));
  demoCustomerEvidenceStore.requests.splice(0, Infinity, ...structuredClone(baseline.requests));
  demoCustomerEvidenceStore.evidence.splice(0, Infinity, ...structuredClone(baseline.evidence));
  demoCustomerEvidenceStore.links.splice(0, Infinity, ...structuredClone(baseline.links));
  demoCustomerEvidenceStore.opportunities.splice(0, Infinity, ...structuredClone(baseline.opportunities));
});

afterAll(() => {
  if (priorPersistenceMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
  else process.env.KANBAN_PERSISTENCE_MODE = priorPersistenceMode;
});

describe("customer evidence contracts", () => {
  it("requires explicit consent and bounded provenance", () => {
    expect(() => customerSchema.parse({ name: "Acme" })).toThrow();
    expect(() => evidenceSchema.parse({ sensitivity: "internal" })).toThrow();
    expect(evidenceSchema.parse({ kind: "request", quote: "Please improve search", sensitivity: "customer_approved" })).toMatchObject({
      sensitivity: "customer_approved",
      sourceSystem: "manual",
      inputReferences: [],
      links: [],
    });
  });

  it("validates unique typed links, bounded filters, aggregation provenance, and review reasons", () => {
    expect(evidenceLinkInputSchema.parse({ targetType: "saved_view", targetId: "view-1" })).toEqual({ targetType: "saved_view", targetId: "view-1" });
    expect(() => evidenceSchema.parse({
      kind: "request",
      quote: "Duplicate links",
      sensitivity: "internal",
      links: [{ targetType: "project", targetId: "p1" }, { targetType: "project", targetId: "p1" }],
    })).toThrow(/unique/i);
    expect(() => customerInsightQuerySchema.parse({ projectId: "p1", issueId: "issue-1" })).toThrow(/one contextual target/i);
    expect(customerInsightAggregationSchema.parse({})).toMatchObject({
      modelVersion: "curve-keyword-cluster-v1",
      extractorVersion: "curve-evidence-extractor-v1",
      promptReference: "builtin:customer-theme-v1",
    });
    expect(() => opportunityReviewSchema.parse({ decision: "accepted", reason: " " })).toThrow();
  });
});

describe("customer evidence demo runtime", () => {
  it("denies members across the ledger and contextual surfaces", async () => {
    await expect(listEvidence(member)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(queryCustomerInsights(member, { projectId: "p1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(exportCustomerInsightsCsv(member, { projectId: "p1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("returns approved project context while excluding restricted evidence from JSON and CSV", async () => {
    const result = await queryCustomerInsights(manager, { projectId: "p1" });
    expect(result.evidence).toHaveLength(1);
    expect(result.evidence[0]?.quote).toContain("Show what changed");
    expect(JSON.stringify(result)).not.toContain("Restricted commercial terms");
    const csv = await exportCustomerInsightsCsv(manager, { projectId: "p1", includeInternal: true });
    expect(csv.total).toBe(1);
    expect(csv.content).toContain("Show what changed");
    expect(csv.content).not.toContain("Restricted commercial terms");
  });

  it("keeps customer quotes out of broad workspace search by default", async () => {
    const restricted = "Restricted commercial terms must stay in the evidence ledger.";
    const results = await workRuntime.search(manager, { query: restricted, pageSize: 20 });
    expect(results.records).toEqual([]);
    expect(JSON.stringify(results)).not.toContain(restricted);
  });

  it("validates demo link targets and exposes reviewed evidence through the same contextual query", async () => {
    await expect(createEvidence(manager, {
      kind: "navigation",
      quote: "Invalid project evidence",
      sensitivity: "customer_approved",
      links: [{ targetType: "project", targetId: "missing-project" }],
    }, "request-invalid")).rejects.toMatchObject({ code: "NOT_FOUND" });

    const created = await createEvidence(manager, {
      kind: "navigation",
      quote: "Preview the exact navigation changes before release.",
      sourceSystem: "interview",
      sourceExternalId: "interview-new-1",
      sensitivity: "customer_approved",
      extractorVersion: "human-v1",
      inputReferences: ["interview:new"],
      links: [{ targetType: "project", targetId: "p1" }],
    }, "request-create") as { id: string };
    expect((await queryCustomerInsights(manager, { projectId: "p1" })).evidence.map(({ id }) => id)).not.toContain(created.id);
    await reviewEvidence(manager, created.id, { decision: "accepted", reason: "Verified against the interview." }, "request-review");
    const result = await queryCustomerInsights(manager, { projectId: "p1" });
    expect(result.evidence.find(({ id }) => id === created.id)).toMatchObject({
      quote: "Preview the exact navigation changes before release.",
      sourceSystem: "interview",
      sourceExternalId: "interview-new-1",
    });
  });

  it("generates reproducible themes with frozen provenance and a human decision", async () => {
    const first = await aggregateCustomerThemes(manager, {}, "aggregate-1");
    const second = await aggregateCustomerThemes(manager, {}, "aggregate-2");
    expect(second).toEqual(first);
    expect(first.candidates[0]).toMatchObject({
      datasetVersion: first.datasetVersion,
      modelVersion: "curve-keyword-cluster-v1",
      extractorVersion: "curve-evidence-extractor-v1",
      promptReference: "builtin:customer-theme-v1",
      reviewStatus: "proposed",
    });
    expect(first.candidates[0]?.inputReferences).toContain(`evidence:${first.candidates[0]?.evidenceIds[0]}`);

    const reviewed = await reviewCustomerTheme(
      manager,
      first.candidates[0]!.id,
      { decision: "accepted", reason: "The source evidence is retained and customer approved." },
      "theme-review",
    );
    expect(reviewed).toMatchObject({
      reviewStatus: "accepted",
      reviewedBy: manager.userId,
      reviewReason: "The source evidence is retained and customer approved.",
    });
    const contextual = await queryCustomerInsights(manager, { projectId: "p1" });
    expect(contextual.themes.map(({ id }) => id)).toContain(reviewed.id);
  });
});
