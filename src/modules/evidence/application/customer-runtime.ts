import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { assertTeamAccess } from "@/lib/auth/authorization";
import { getPrisma } from "@/lib/db";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { assertCustomerEvidenceManager, customerEvidencePrivacy } from "../domain/customer-privacy";
import {
  customerRequestSchema,
  customerSchema,
  evidenceReviewSchema,
  evidenceSchema,
  type EvidenceInput,
  type OpportunityReviewInput,
} from "./customer-schemas";

const DEMO_CUSTOMER_ID = "a1000000-0000-4000-8000-000000000001";
const DEMO_REQUEST_ID = "a2000000-0000-4000-8000-000000000001";
const DEMO_EVIDENCE_ID = "a3000000-0000-4000-8000-000000000001";
const DEMO_RESTRICTED_EVIDENCE_ID = "a3000000-0000-4000-8000-000000000002";
const demoTimestamp = "2026-07-23T12:00:00.000Z";

export type DemoCustomerRecord = {
  id: string;
  workspaceId: string;
  name: string;
  segment?: string;
  consentClass: "internal" | "customer_approved" | "restricted";
  retentionClass: "standard" | "extended" | "legal_hold";
  retentionUntil?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type DemoCustomerRequestRecord = {
  id: string;
  workspaceId: string;
  customerId: string;
  title: string;
  quote?: string;
  sourceSystem: string;
  sourceExternalId?: string;
  sensitivity: "internal" | "customer_approved" | "restricted";
  retentionUntil?: string;
  valueScore?: number;
  riskScore?: number;
  status: string;
  linkedIssueId?: string;
  linkedProjectId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type DemoEvidenceRecord = {
  id: string;
  workspaceId: string;
  customerId?: string;
  requestId?: string;
  kind: string;
  quote: string;
  sourceUrl?: string;
  sourceSystem: string;
  sourceExternalId?: string;
  sensitivity: "internal" | "customer_approved" | "restricted";
  retentionUntil?: string;
  modelVersion?: string;
  extractorVersion?: string;
  promptReference?: string;
  inputReferences: string[];
  confidence?: number;
  reviewStatus: "proposed" | "accepted" | "rejected";
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type DemoEvidenceLinkRecord = {
  id: string;
  workspaceId: string;
  evidenceId: string;
  targetType: "issue" | "project" | "saved_view" | "customer_request" | "customer" | "opportunity";
  targetId: string;
  createdBy: string;
  createdAt: string;
};

export type DemoOpportunityRecord = {
  id: string;
  workspaceId: string;
  themeKey: string;
  title: string;
  description: string;
  expectedValue?: number;
  evidenceIds: string[];
  datasetVersion: string;
  modelVersion: string;
  extractorVersion?: string;
  promptReference?: string;
  inputReferences: string[];
  confidence?: number;
  reviewStatus: "proposed" | "accepted" | "rejected";
  reviewedBy?: string;
  reviewedAt?: string;
  reviewReason?: string;
  status: string;
  ownerId?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

type DemoCustomerEvidenceStore = {
  customers: DemoCustomerRecord[];
  requests: DemoCustomerRequestRecord[];
  evidence: DemoEvidenceRecord[];
  links: DemoEvidenceLinkRecord[];
  opportunities: DemoOpportunityRecord[];
};

export const demoCustomerEvidenceStore: DemoCustomerEvidenceStore = {
  customers: [{
    id: DEMO_CUSTOMER_ID,
    workspaceId: "workspace-curve",
    name: "Northstar Labs",
    segment: "Enterprise",
    consentClass: "customer_approved" as const,
    retentionClass: "standard" as const,
    retentionUntil: "2030-12-31T23:59:59.000Z",
    createdBy: "u1",
    createdAt: demoTimestamp,
    updatedAt: demoTimestamp,
  }],
  requests: [{
    id: DEMO_REQUEST_ID,
    workspaceId: "workspace-curve",
    customerId: DEMO_CUSTOMER_ID,
    title: "Make navigation changes easier to understand",
    quote: "Show what changed before asking our teams to adopt the new navigation.",
    sourceSystem: "interview",
    sourceExternalId: "northstar-2026-07",
    sensitivity: "customer_approved" as const,
    retentionUntil: "2030-12-31T23:59:59.000Z",
    valueScore: 84,
    riskScore: 64,
    status: "new",
    linkedProjectId: "p1",
    createdBy: "u1",
    createdAt: demoTimestamp,
    updatedAt: demoTimestamp,
  }],
  evidence: [{
    id: DEMO_EVIDENCE_ID,
    workspaceId: "workspace-curve",
    customerId: DEMO_CUSTOMER_ID,
    requestId: DEMO_REQUEST_ID,
    kind: "navigation_clarity",
    quote: "Show what changed before asking our teams to adopt the new navigation.",
    sourceUrl: "https://example.com/research/northstar-navigation",
    sourceSystem: "interview",
    sourceExternalId: "northstar-2026-07-quote-1",
    sensitivity: "customer_approved" as const,
    retentionUntil: "2030-12-31T23:59:59.000Z",
    extractorVersion: "human-v1",
    inputReferences: ["interview:northstar-2026-07"],
    confidence: 96,
    reviewStatus: "accepted" as const,
    reviewedBy: "u1",
    reviewedAt: demoTimestamp,
    reviewReason: "Verified against the interview record.",
    createdBy: "u1",
    createdAt: demoTimestamp,
    updatedAt: demoTimestamp,
  }, {
    id: DEMO_RESTRICTED_EVIDENCE_ID,
    workspaceId: "workspace-curve",
    customerId: DEMO_CUSTOMER_ID,
    kind: "commercial_risk",
    quote: "Restricted commercial terms must stay in the evidence ledger.",
    sourceSystem: "account_notes",
    sourceExternalId: "northstar-restricted-1",
    sensitivity: "restricted" as const,
    retentionUntil: "2030-12-31T23:59:59.000Z",
    inputReferences: [],
    confidence: 100,
    reviewStatus: "accepted" as const,
    reviewedBy: "u1",
    reviewedAt: demoTimestamp,
    reviewReason: "Restricted source verified.",
    createdBy: "u1",
    createdAt: demoTimestamp,
    updatedAt: demoTimestamp,
  }],
  links: [{
    id: "a4000000-0000-4000-8000-000000000001",
    workspaceId: "workspace-curve",
    evidenceId: DEMO_EVIDENCE_ID,
    targetType: "project" as const,
    targetId: "p1",
    createdBy: "u1",
    createdAt: demoTimestamp,
  }, {
    id: "a4000000-0000-4000-8000-000000000002",
    workspaceId: "workspace-curve",
    evidenceId: DEMO_RESTRICTED_EVIDENCE_ID,
    targetType: "project" as const,
    targetId: "p1",
    createdBy: "u1",
    createdAt: demoTimestamp,
  }],
  opportunities: [],
};

export function isCustomerEvidencePostgresMode() {
  if (process.env.KANBAN_PERSISTENCE_MODE === "postgres") return true;
  if (process.env.KANBAN_PERSISTENCE_MODE === "demo" && process.env.NODE_ENV !== "production") return false;
  throw Object.assign(new Error("Customer-evidence persistence mode is not explicitly configured."), { code: "CONFIGURATION_INVALID" });
}

function payloadHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function mutationEvidence(
  tx: Prisma.TransactionClient,
  input: {
    actor: TransitionActor;
    requestId: string;
    eventType: string;
    resourceType: string;
    resourceId: string;
    metadata: Record<string, unknown>;
  },
) {
  const metadata = input.metadata as Prisma.InputJsonValue;
  await tx.activity.create({
    data: {
      workspaceId: input.actor.workspaceId,
      actorId: input.actor.userId,
      eventType: input.eventType,
      newValue: metadata,
      requestId: input.requestId,
    },
  });
  await tx.auditEvent.create({
    data: {
      workspaceId: input.actor.workspaceId,
      actorId: input.actor.userId,
      action: input.eventType,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      requestId: input.requestId,
      metadata,
    },
  });
  await tx.outboxEvent.create({
    data: {
      workspaceId: input.actor.workspaceId,
      eventType: input.eventType,
      aggregateType: input.resourceType,
      aggregateId: input.resourceId,
      payload: metadata,
      deduplicationKey: `${input.eventType}:${input.resourceId}`,
    },
  });
}

async function replay(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  idempotencyKey: string | undefined,
  hash: string,
) {
  if (!idempotencyKey) return null;
  const prior = await findValidIdempotencyReplay(tx, {
    workspaceId: actor.workspaceId,
    actorId: actor.userId,
    keyHash: idempotencyKey,
  });
  if (!prior) return null;
  if (prior.payloadHash !== hash) {
    throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
  }
  return JSON.parse(JSON.stringify(prior.response));
}

async function retainReplay(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  idempotencyKey: string | undefined,
  hash: string,
  response: unknown,
) {
  if (!idempotencyKey) return;
  await tx.idempotencyKey.create({
    data: {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      keyHash: idempotencyKey,
      payloadHash: hash,
      response: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue,
      expiresAt: idempotencyRetentionUntil(),
    },
  });
}

function assertUuid(value: string, label: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw Object.assign(new Error(`${label} must be a UUID.`), { code: "VALIDATION_FAILED" });
  }
}

async function validateEvidenceLink(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  targetType: EvidenceInput["links"][number]["targetType"],
  targetId: string,
) {
  assertUuid(targetId, "Evidence link target");
  if (targetType === "issue") {
    const issue = await tx.issue.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId, archivedAt: null }, select: { teamId: true } });
    if (!issue) throw Object.assign(new Error("Linked issue was not found."), { code: "NOT_FOUND" });
    assertTeamAccess(actor, actor.workspaceId, issue.teamId, "team.read");
    return;
  }
  if (targetType === "project") {
    const project = await tx.project.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId, archivedAt: null }, select: { teamId: true } });
    if (!project) throw Object.assign(new Error("Linked project was not found."), { code: "NOT_FOUND" });
    assertTeamAccess(actor, actor.workspaceId, project.teamId, "team.read");
    return;
  }
  if (targetType === "saved_view") {
    const view = await tx.savedView.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId }, select: { ownerId: true, visibility: true, teamId: true } });
    const visible = view && (actor.role === "admin"
      || view.ownerId === actor.userId
      || view.visibility === "workspace"
      || (view.visibility === "team" && Boolean(view.teamId && actor.teamIds.includes(view.teamId))));
    if (!visible) throw Object.assign(new Error("Linked saved view was not found."), { code: "NOT_FOUND" });
    return;
  }
  const target = targetType === "customer"
    ? await tx.customer.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId }, select: { id: true } })
    : targetType === "customer_request"
      ? await tx.customerRequest.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId }, select: { id: true } })
      : await tx.opportunity.findFirst({ where: { id: targetId, workspaceId: actor.workspaceId }, select: { id: true } });
  if (!target) throw Object.assign(new Error(`Linked ${targetType.replace("_", " ")} was not found.`), { code: "NOT_FOUND" });
}

async function validateDemoEvidenceLink(
  actor: TransitionActor,
  targetType: EvidenceInput["links"][number]["targetType"],
  targetId: string,
) {
  if (targetType === "issue" || targetType === "project") {
    const { demoState } = await import("@/modules/work/application/demo-runtime");
    const target = targetType === "issue"
      ? demoState.issues.find((candidate) => candidate.id === targetId)
      : demoState.projects.find((candidate) => candidate.id === targetId);
    if (!target) throw Object.assign(new Error(`Linked ${targetType} was not found.`), { code: "NOT_FOUND" });
    assertTeamAccess(actor, actor.workspaceId, target.teamId, "team.read");
    return;
  }
  if (targetType === "saved_view") {
    const { getView } = await import("@/modules/work/application/views-runtime");
    await getView(actor, targetId);
    return;
  }
  const found = targetType === "customer"
    ? demoCustomerEvidenceStore.customers.some((candidate) => candidate.id === targetId && candidate.workspaceId === actor.workspaceId)
    : targetType === "customer_request"
      ? demoCustomerEvidenceStore.requests.some((candidate) => candidate.id === targetId && candidate.workspaceId === actor.workspaceId)
      : demoCustomerEvidenceStore.opportunities.some((candidate) => candidate.id === targetId && candidate.workspaceId === actor.workspaceId);
  if (!found) throw Object.assign(new Error(`Linked ${targetType.replace("_", " ")} was not found.`), { code: "NOT_FOUND" });
}

async function auditCustomerEvidenceRead(
  actor: TransitionActor,
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: Record<string, unknown>,
) {
  await getPrisma().auditEvent.create({
    data: {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      action,
      resourceType,
      resourceId,
      requestId: crypto.randomUUID(),
      metadata: metadata as Prisma.InputJsonValue,
    },
  });
}

export async function createCustomer(
  actor: TransitionActor,
  raw: unknown,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = customerSchema.parse(raw);
  if (!isCustomerEvidencePostgresMode()) {
    const now = new Date().toISOString();
    const row: DemoCustomerRecord = {
      id: crypto.randomUUID(),
      workspaceId: actor.workspaceId,
      ...input,
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    demoCustomerEvidenceStore.customers.push(row);
    return row;
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = payloadHash(input);
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return prior;
    const row = await tx.customer.create({
      data: {
        workspaceId: actor.workspaceId,
        name: input.name,
        segment: input.segment,
        consentClass: input.consentClass,
        retentionClass: input.retentionClass,
        retentionUntil: input.retentionUntil ? new Date(input.retentionUntil) : undefined,
        createdBy: actor.userId,
      },
    });
    await mutationEvidence(tx, {
      actor,
      requestId,
      eventType: "customer.created",
      resourceType: "customer",
      resourceId: row.id,
      metadata: { customerId: row.id, consentClass: row.consentClass, retentionClass: row.retentionClass },
    });
    await retainReplay(tx, actor, idempotencyKey, hash, row);
    return row;
  });
}

export async function listCustomers(actor: TransitionActor) {
  assertCustomerEvidenceManager(actor);
  if (!isCustomerEvidencePostgresMode()) {
    return demoCustomerEvidenceStore.customers.filter((customer) => customer.workspaceId === actor.workspaceId);
  }
  const rows = await getPrisma().customer.findMany({
    where: { workspaceId: actor.workspaceId },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: {
      id: true,
      name: true,
      segment: true,
      consentClass: true,
      retentionClass: true,
      retentionUntil: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  await auditCustomerEvidenceRead(actor, "customer.ledger.read", "workspace", actor.workspaceId, { customerCount: rows.length });
  return rows;
}

function redactRequest<T extends {
  quote: string | null | undefined;
  sensitivity: string;
  retentionUntil: Date | string | null | undefined;
  customer: { retentionUntil: Date | string | null; retentionClass: string };
}>(request: T) {
  const privacy = customerEvidencePrivacy({
    sensitivity: request.sensitivity as "internal" | "customer_approved" | "restricted",
    reviewStatus: "accepted",
    evidenceRetentionUntil: request.retentionUntil,
    customerRetentionUntil: request.customer.retentionUntil,
    retentionClass: request.customer.retentionClass,
  }, "ledger");
  return {
    ...request,
    quote: privacy.retained ? request.quote : null,
    redacted: !privacy.retained,
    privacyReason: privacy.reason,
  };
}

export async function listCustomerRequests(actor: TransitionActor, customerId?: string) {
  assertCustomerEvidenceManager(actor);
  if (!isCustomerEvidencePostgresMode()) {
    const customers = new Map(demoCustomerEvidenceStore.customers.map((customer) => [customer.id, customer]));
    return demoCustomerEvidenceStore.requests
      .filter((request) => request.workspaceId === actor.workspaceId && (!customerId || request.customerId === customerId))
      .map((request) => {
        const customer = customers.get(request.customerId);
        return redactRequest({
          ...request,
          quote: request.quote ?? null,
          retentionUntil: request.retentionUntil ?? null,
          customer: customer
            ? { retentionUntil: customer.retentionUntil ?? null, retentionClass: customer.retentionClass }
            : { retentionUntil: null, retentionClass: "standard" },
        });
      });
  }
  const prisma = getPrisma();
  const rows = await prisma.customerRequest.findMany({
    where: { workspaceId: actor.workspaceId, ...(customerId ? { customerId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      customerId: true,
      title: true,
      quote: true,
      sourceSystem: true,
      sourceExternalId: true,
      sensitivity: true,
      retentionUntil: true,
      valueScore: true,
      riskScore: true,
      status: true,
      linkedIssueId: true,
      linkedProjectId: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  const customers = await prisma.customer.findMany({
    where: { workspaceId: actor.workspaceId, id: { in: [...new Set(rows.map((row) => row.customerId))] } },
    select: { id: true, retentionUntil: true, retentionClass: true },
  });
  const customersById = new Map(customers.map((customer) => [customer.id, customer]));
  const redacted = rows.map((row) => redactRequest({ ...row, customer: customersById.get(row.customerId) ?? { retentionUntil: null, retentionClass: "standard" } }));
  await auditCustomerEvidenceRead(actor, "customer.requests.read", customerId ? "customer" : "workspace", customerId ?? actor.workspaceId, {
    requestCount: redacted.length,
    redactedCount: redacted.filter((row) => row.redacted).length,
  });
  return redacted;
}

export async function createCustomerRequest(
  actor: TransitionActor,
  raw: unknown,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = customerRequestSchema.parse(raw);
  if (!isCustomerEvidencePostgresMode()) {
    const customer = demoCustomerEvidenceStore.customers.find((candidate) => candidate.id === input.customerId && candidate.workspaceId === actor.workspaceId);
    if (!customer) throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
    const now = new Date().toISOString();
    const row: DemoCustomerRequestRecord = {
      id: crypto.randomUUID(),
      workspaceId: actor.workspaceId,
      ...input,
      status: "new",
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    demoCustomerEvidenceStore.requests.push(row);
    return row;
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = payloadHash(input);
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return prior;
    const customer = await tx.customer.findFirst({ where: { id: input.customerId, workspaceId: actor.workspaceId }, select: { id: true } });
    if (!customer) throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
    if (input.linkedIssueId) await validateEvidenceLink(tx, actor, "issue", input.linkedIssueId);
    if (input.linkedProjectId) await validateEvidenceLink(tx, actor, "project", input.linkedProjectId);
    const row = await tx.customerRequest.create({
      data: {
        workspaceId: actor.workspaceId,
        customerId: input.customerId,
        title: input.title,
        quote: input.quote,
        sourceSystem: input.sourceSystem,
        sourceExternalId: input.sourceExternalId,
        sensitivity: input.sensitivity,
        retentionUntil: input.retentionUntil ? new Date(input.retentionUntil) : undefined,
        valueScore: input.valueScore,
        riskScore: input.riskScore,
        linkedIssueId: input.linkedIssueId,
        linkedProjectId: input.linkedProjectId,
        createdBy: actor.userId,
      },
    });
    await mutationEvidence(tx, {
      actor,
      requestId,
      eventType: "customer.request.created",
      resourceType: "customer_request",
      resourceId: row.id,
      metadata: { requestId: row.id, customerId: input.customerId, sourceSystem: row.sourceSystem },
    });
    await retainReplay(tx, actor, idempotencyKey, hash, row);
    return row;
  });
}

function redactEvidence<T extends {
  quote: string;
  sensitivity: string;
  reviewStatus: string;
  retentionUntil: Date | string | null | undefined;
  customer?: { retentionUntil: Date | string | null; retentionClass: string } | null;
}>(evidence: T) {
  const privacy = customerEvidencePrivacy({
    sensitivity: evidence.sensitivity as "internal" | "customer_approved" | "restricted",
    reviewStatus: evidence.reviewStatus,
    evidenceRetentionUntil: evidence.retentionUntil,
    customerRetentionUntil: evidence.customer?.retentionUntil,
    retentionClass: evidence.customer?.retentionClass,
  }, "ledger");
  return {
    ...evidence,
    quote: privacy.retained ? evidence.quote : null,
    redacted: !privacy.retained,
    privacyReason: privacy.reason,
  };
}

export async function createEvidence(
  actor: TransitionActor,
  raw: unknown,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = evidenceSchema.parse(raw);
  if (!isCustomerEvidencePostgresMode()) {
    if (input.customerId && !demoCustomerEvidenceStore.customers.some((customer) => customer.id === input.customerId && customer.workspaceId === actor.workspaceId)) {
      throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
    }
    if (input.requestId && !demoCustomerEvidenceStore.requests.some((request) => request.id === input.requestId && request.workspaceId === actor.workspaceId)) {
      throw Object.assign(new Error("Customer request was not found."), { code: "NOT_FOUND" });
    }
    for (const link of input.links) await validateDemoEvidenceLink(actor, link.targetType, link.targetId);
    const now = new Date().toISOString();
    const { links, ...record } = input;
    const row: DemoEvidenceRecord = {
      id: crypto.randomUUID(),
      workspaceId: actor.workspaceId,
      ...record,
      inputReferences: record.inputReferences,
      reviewStatus: "proposed",
      createdBy: actor.userId,
      createdAt: now,
      updatedAt: now,
    };
    demoCustomerEvidenceStore.evidence.push(row);
    const createdLinks = links.map((link): DemoEvidenceLinkRecord => ({
      id: crypto.randomUUID(),
      workspaceId: actor.workspaceId,
      evidenceId: row.id,
      ...link,
      createdBy: actor.userId,
      createdAt: now,
    }));
    demoCustomerEvidenceStore.links.push(...createdLinks);
    return { ...row, links: createdLinks };
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = payloadHash(input);
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return prior;
    if (input.customerId && !(await tx.customer.findFirst({ where: { id: input.customerId, workspaceId: actor.workspaceId }, select: { id: true } }))) {
      throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
    }
    if (input.requestId && !(await tx.customerRequest.findFirst({ where: { id: input.requestId, workspaceId: actor.workspaceId }, select: { id: true } }))) {
      throw Object.assign(new Error("Customer request was not found."), { code: "NOT_FOUND" });
    }
    for (const link of input.links) await validateEvidenceLink(tx, actor, link.targetType, link.targetId);
    const row = await tx.evidence.create({
      data: {
        workspaceId: actor.workspaceId,
        customerId: input.customerId,
        requestId: input.requestId,
        kind: input.kind,
        quote: input.quote,
        sourceUrl: input.sourceUrl,
        sourceSystem: input.sourceSystem,
        sourceExternalId: input.sourceExternalId,
        sensitivity: input.sensitivity,
        retentionUntil: input.retentionUntil ? new Date(input.retentionUntil) : undefined,
        modelVersion: input.modelVersion,
        extractorVersion: input.extractorVersion,
        promptReference: input.promptReference,
        inputReferences: input.inputReferences as Prisma.InputJsonValue,
        confidence: input.confidence,
        createdBy: actor.userId,
      },
    });
    const links = await Promise.all(input.links.map((link) => tx.evidenceLink.create({
      data: {
        workspaceId: actor.workspaceId,
        evidenceId: row.id,
        targetType: link.targetType,
        targetId: link.targetId,
        createdBy: actor.userId,
      },
    })));
    const response = { ...row, links };
    await mutationEvidence(tx, {
      actor,
      requestId,
      eventType: "customer.evidence.created",
      resourceType: "evidence",
      resourceId: row.id,
      metadata: {
        evidenceId: row.id,
        sensitivity: input.sensitivity,
        sourceSystem: input.sourceSystem,
        linkTargets: links.map((link) => ({ targetType: link.targetType, targetId: link.targetId })),
      },
    });
    await retainReplay(tx, actor, idempotencyKey, hash, response);
    return response;
  });
}

export async function listEvidence(actor: TransitionActor, customerId?: string) {
  assertCustomerEvidenceManager(actor);
  if (!isCustomerEvidencePostgresMode()) {
    const customers = new Map(demoCustomerEvidenceStore.customers.map((customer) => [customer.id, customer]));
    return demoCustomerEvidenceStore.evidence
      .filter((evidence) => evidence.workspaceId === actor.workspaceId && (!customerId || evidence.customerId === customerId))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .map((evidence) => redactEvidence({
        ...evidence,
        retentionUntil: evidence.retentionUntil ?? null,
        customer: evidence.customerId
          ? (() => {
              const customer = customers.get(evidence.customerId!);
              return customer ? { retentionUntil: customer.retentionUntil ?? null, retentionClass: customer.retentionClass } : null;
            })()
          : null,
        links: demoCustomerEvidenceStore.links.filter((link) => link.evidenceId === evidence.id),
      }));
  }
  const prisma = getPrisma();
  const rows = await prisma.evidence.findMany({
    where: { workspaceId: actor.workspaceId, customerId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  const customerIds = [...new Set(rows.flatMap((row) => row.customerId ? [row.customerId] : []))];
  const [customers, links] = await Promise.all([
    customerIds.length
      ? prisma.customer.findMany({ where: { workspaceId: actor.workspaceId, id: { in: customerIds } }, select: { id: true, retentionUntil: true, retentionClass: true } })
      : [],
    rows.length
      ? prisma.evidenceLink.findMany({ where: { workspaceId: actor.workspaceId, evidenceId: { in: rows.map((row) => row.id) } }, orderBy: [{ targetType: "asc" }, { targetId: "asc" }] })
      : [],
  ]);
  const customersById = new Map(customers.map((customer) => [customer.id, customer]));
  const redacted = rows.map((row) => redactEvidence({
    ...row,
    customer: row.customerId ? customersById.get(row.customerId) ?? null : null,
    links: links.filter((link) => link.evidenceId === row.id),
  }));
  await auditCustomerEvidenceRead(actor, "customer.evidence.read", customerId ? "customer" : "workspace", customerId ?? actor.workspaceId, {
    evidenceCount: redacted.length,
    redactedCount: redacted.filter((row) => row.redacted).length,
  });
  return redacted;
}

export async function reviewEvidence(
  actor: TransitionActor,
  evidenceId: string,
  raw: OpportunityReviewInput,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = evidenceReviewSchema.parse(raw);
  if (!isCustomerEvidencePostgresMode()) {
    const evidence = demoCustomerEvidenceStore.evidence.find((candidate) => candidate.id === evidenceId && candidate.workspaceId === actor.workspaceId);
    if (!evidence) throw Object.assign(new Error("Evidence was not found."), { code: "NOT_FOUND" });
    const now = new Date().toISOString();
    Object.assign(evidence, { reviewStatus: input.decision, reviewedBy: actor.userId, reviewedAt: now, reviewReason: input.reason, updatedAt: now });
    return evidence;
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = payloadHash({ evidenceId, input });
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return prior;
    const existing = await tx.evidence.findFirst({ where: { id: evidenceId, workspaceId: actor.workspaceId }, select: { id: true } });
    if (!existing) throw Object.assign(new Error("Evidence was not found."), { code: "NOT_FOUND" });
    const row = await tx.evidence.update({
      where: { id: evidenceId },
      data: { reviewStatus: input.decision, reviewedBy: actor.userId, reviewedAt: new Date(), reviewReason: input.reason },
    });
    await mutationEvidence(tx, {
      actor,
      requestId,
      eventType: "customer.evidence.reviewed",
      resourceType: "evidence",
      resourceId: row.id,
      metadata: { evidenceId: row.id, decision: input.decision, reason: input.reason },
    });
    await retainReplay(tx, actor, idempotencyKey, hash, row);
    return row;
  });
}
