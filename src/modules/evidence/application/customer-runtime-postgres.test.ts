import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TransitionActor } from "@/modules/kanban/domain/types";

const database = vi.hoisted(() => {
  const tx = {
    customer: { findFirst: vi.fn(), findMany: vi.fn() },
    customerRequest: { findFirst: vi.fn() },
    evidence: { create: vi.fn(), findMany: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
    evidenceLink: { create: vi.fn(), findMany: vi.fn() },
    issue: { findFirst: vi.fn() },
    project: { findFirst: vi.fn() },
    savedView: { findFirst: vi.fn() },
    opportunity: { findFirst: vi.fn() },
    activity: { create: vi.fn() },
    auditEvent: { create: vi.fn() },
    outboxEvent: { create: vi.fn() },
    idempotencyKey: { create: vi.fn() },
  };
  const client = {
    ...tx,
    $transaction: vi.fn(async (callback: (value: typeof tx) => unknown) => callback(tx)),
  };
  return { client, tx };
});

vi.mock("@/lib/db", () => ({ getPrisma: () => database.client }));
vi.mock("@/lib/idempotency", () => ({
  findValidIdempotencyReplay: vi.fn().mockResolvedValue(null),
  idempotencyRetentionUntil: () => new Date("2026-07-24T00:00:00.000Z"),
}));

import { createEvidence, listEvidence } from "./customer-runtime";

const previousMode = process.env.KANBAN_PERSISTENCE_MODE;
process.env.KANBAN_PERSISTENCE_MODE = "postgres";

const actor: TransitionActor = {
  userId: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  role: "manager",
  teamIds: ["33333333-3333-4333-8333-333333333333"],
};
const projectId = "44444444-4444-4444-8444-444444444444";
const evidenceId = "55555555-5555-4555-8555-555555555555";

beforeEach(() => {
  vi.clearAllMocks();
  database.client.$transaction.mockImplementation(async (callback: (value: typeof database.tx) => unknown) => callback(database.tx));
  database.tx.customer.findFirst.mockResolvedValue({ id: "66666666-6666-4666-8666-666666666666" });
  database.tx.project.findFirst.mockResolvedValue({ teamId: actor.teamIds[0] });
  database.tx.evidence.create.mockResolvedValue({
    id: evidenceId,
    workspaceId: actor.workspaceId,
    customerId: "66666666-6666-4666-8666-666666666666",
    requestId: null,
    kind: "navigation",
    quote: "Preview navigation changes.",
    sourceUrl: null,
    sourceSystem: "interview",
    sourceExternalId: "source-1",
    sensitivity: "customer_approved",
    retentionUntil: null,
    modelVersion: null,
    extractorVersion: "human-v1",
    promptReference: null,
    inputReferences: [],
    confidence: 90,
    reviewStatus: "proposed",
    reviewedBy: null,
    reviewedAt: null,
    reviewReason: null,
    createdBy: actor.userId,
    createdAt: new Date("2026-07-23T00:00:00.000Z"),
    updatedAt: new Date("2026-07-23T00:00:00.000Z"),
  });
  database.tx.evidenceLink.create.mockResolvedValue({
    id: "77777777-7777-4777-8777-777777777777",
    workspaceId: actor.workspaceId,
    evidenceId,
    targetType: "project",
    targetId: projectId,
    createdBy: actor.userId,
    createdAt: new Date("2026-07-23T00:00:00.000Z"),
  });
  database.tx.activity.create.mockResolvedValue({});
  database.tx.auditEvent.create.mockResolvedValue({});
  database.tx.outboxEvent.create.mockResolvedValue({});
  database.client.auditEvent.create.mockResolvedValue({});
});

afterAll(() => {
  if (previousMode === undefined) delete process.env.KANBAN_PERSISTENCE_MODE;
  else process.env.KANBAN_PERSISTENCE_MODE = previousMode;
});

describe("customer evidence PostgreSQL runtime", () => {
  it("validates the typed target and writes evidence, link, activity, audit, and outbox in one transaction", async () => {
    const result = await createEvidence(actor, {
      customerId: "66666666-6666-4666-8666-666666666666",
      kind: "navigation",
      quote: "Preview navigation changes.",
      sourceSystem: "interview",
      sourceExternalId: "source-1",
      sensitivity: "customer_approved",
      extractorVersion: "human-v1",
      confidence: 90,
      links: [{ targetType: "project", targetId: projectId }],
    }, "request-create");

    expect(database.client.$transaction).toHaveBeenCalledOnce();
    expect(database.tx.project.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: projectId, workspaceId: actor.workspaceId, archivedAt: null },
    }));
    expect(database.tx.evidence.create).toHaveBeenCalledOnce();
    expect(database.tx.evidenceLink.create).toHaveBeenCalledOnce();
    expect(database.tx.activity.create).toHaveBeenCalledOnce();
    expect(database.tx.auditEvent.create).toHaveBeenCalledOnce();
    expect(database.tx.outboxEvent.create).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ id: evidenceId, links: [expect.objectContaining({ targetType: "project", targetId: projectId })] });
  });

  it("rejects a missing or cross-workspace target before writing evidence", async () => {
    database.tx.project.findFirst.mockResolvedValueOnce(null);
    await expect(createEvidence(actor, {
      kind: "navigation",
      quote: "Cross workspace target",
      sourceSystem: "interview",
      sensitivity: "customer_approved",
      links: [{ targetType: "project", targetId: projectId }],
    }, "request-denied")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(database.tx.evidence.create).not.toHaveBeenCalled();
    expect(database.tx.evidenceLink.create).not.toHaveBeenCalled();
  });

  it("propagates audit failure so the surrounding transaction cannot report success", async () => {
    database.tx.auditEvent.create.mockRejectedValueOnce(new Error("audit unavailable"));
    await expect(createEvidence(actor, {
      kind: "navigation",
      quote: "Atomic evidence",
      sourceSystem: "interview",
      sensitivity: "customer_approved",
      links: [{ targetType: "project", targetId: projectId }],
    }, "request-atomic")).rejects.toThrow("audit unavailable");
    expect(database.tx.outboxEvent.create).not.toHaveBeenCalled();
  });

  it("redacts expired ledger text and audits the scoped manager read", async () => {
    database.client.evidence.findMany.mockResolvedValue([{
      id: evidenceId,
      workspaceId: actor.workspaceId,
      customerId: "66666666-6666-4666-8666-666666666666",
      requestId: null,
      kind: "expired",
      quote: "Expired private quote",
      sourceUrl: null,
      sourceSystem: "interview",
      sourceExternalId: "expired-1",
      sensitivity: "customer_approved",
      retentionUntil: new Date("2020-01-01T00:00:00.000Z"),
      modelVersion: null,
      extractorVersion: "human-v1",
      promptReference: null,
      inputReferences: [],
      confidence: 90,
      reviewStatus: "accepted",
      reviewedBy: actor.userId,
      reviewedAt: new Date("2020-01-01T00:00:00.000Z"),
      reviewReason: "Historical review",
      createdBy: actor.userId,
      createdAt: new Date("2020-01-01T00:00:00.000Z"),
      updatedAt: new Date("2020-01-01T00:00:00.000Z"),
    }]);
    database.client.customer.findMany.mockResolvedValue([{
      id: "66666666-6666-4666-8666-666666666666",
      retentionUntil: null,
      retentionClass: "standard",
    }]);
    database.client.evidenceLink.findMany.mockResolvedValue([]);

    const rows = await listEvidence(actor);
    expect(rows[0]).toMatchObject({ quote: null, redacted: true, privacyReason: "retention_expired" });
    expect(database.client.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "customer.evidence.read",
        metadata: { evidenceCount: 1, redactedCount: 1 },
      }),
    }));
  });
});
