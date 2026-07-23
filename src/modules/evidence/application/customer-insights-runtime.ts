import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { assertTeamAccess } from "@/lib/auth/authorization";
import { getPrisma } from "@/lib/db";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { getView } from "@/modules/work/application/views-runtime";
import { assertCustomerEvidenceManager, customerEvidencePrivacy } from "../domain/customer-privacy";
import { clusterCustomerEvidence, customerEvidenceDatasetVersion, type ThemeEvidence } from "../domain/customer-themes";
import {
  demoCustomerEvidenceStore,
  isCustomerEvidencePostgresMode,
  type DemoOpportunityRecord,
} from "./customer-runtime";
import {
  customerInsightAggregationSchema,
  customerInsightQuerySchema,
  opportunityReviewSchema,
  type CustomerInsightAggregationInput,
  type CustomerInsightQuery,
  type OpportunityReviewInput,
} from "./customer-schemas";
import {
  customerInsightResponseSchema,
  customerThemeAggregationResponseSchema,
  customerThemeReviewResponseSchema,
  type CustomerTheme,
} from "./customer-insight-schemas";

type EvidenceRow = {
  id: string;
  workspaceId: string;
  customerId: string | null;
  requestId: string | null;
  kind: string;
  quote: string;
  sourceUrl: string | null;
  sourceSystem: string;
  sourceExternalId: string | null;
  sensitivity: string;
  retentionUntil: Date | string | null;
  confidence: number | null;
  reviewStatus: string;
  createdAt: Date | string;
  updatedAt: Date | string;
};

type CustomerRow = {
  id: string;
  name: string;
  segment: string | null;
  consentClass: string;
  retentionClass: string;
  retentionUntil: Date | string | null;
};

type RequestRow = {
  id: string;
  title: string;
  valueScore: number | null;
  riskScore: number | null;
  linkedIssueId: string | null;
  linkedProjectId: string | null;
};

type LinkRow = {
  id: string;
  evidenceId: string;
  targetType: string;
  targetId: string;
};

type OpportunityRow = {
  id: string;
  workspaceId: string;
  themeKey: string;
  title: string;
  description: string;
  evidenceIds: unknown;
  datasetVersion: string;
  modelVersion: string;
  extractorVersion: string | null;
  promptReference: string | null;
  inputReferences: unknown;
  confidence: number | null;
  reviewStatus: string;
  reviewedBy: string | null;
  reviewedAt: Date | string | null;
  reviewReason: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

type OpportunityRecord = OpportunityRow | DemoOpportunityRecord;

function arrayOfStrings(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function asIso(value: Date | string) {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

function asOptionalIso(value: Date | string | null | undefined) {
  return value ? asIso(value) : null;
}

function themeRecord(row: OpportunityRecord): CustomerTheme {
  return customerThemeReviewResponseSchema.parse({
    id: row.id,
    themeKey: row.themeKey,
    title: row.title,
    description: row.description,
    evidenceIds: arrayOfStrings(row.evidenceIds),
    datasetVersion: row.datasetVersion,
    modelVersion: row.modelVersion,
    extractorVersion: row.extractorVersion ?? null,
    promptReference: row.promptReference ?? null,
    inputReferences: arrayOfStrings(row.inputReferences),
    confidence: row.confidence ?? null,
    reviewStatus: row.reviewStatus,
    reviewedBy: row.reviewedBy ?? null,
    reviewedAt: asOptionalIso(row.reviewedAt),
    reviewReason: row.reviewReason ?? null,
    createdAt: asIso(row.createdAt),
    updatedAt: asIso(row.updatedAt),
  });
}

function targetFor(query: CustomerInsightQuery) {
  if (query.projectId) return { type: "project" as const, id: query.projectId };
  if (query.viewId) return { type: "saved_view" as const, id: query.viewId };
  if (query.issueId) return { type: "issue" as const, id: query.issueId };
  if (query.customerId) return { type: "customer" as const, id: query.customerId };
  return { type: "workspace" as const, id: null };
}

async function authorizeTarget(actor: TransitionActor, query: CustomerInsightQuery) {
  if (!isCustomerEvidencePostgresMode()) {
    if (query.projectId || query.issueId) {
      const { demoState } = await import("@/modules/work/application/demo-runtime");
      const target = query.projectId
        ? demoState.projects.find((candidate) => candidate.id === query.projectId)
        : demoState.issues.find((candidate) => candidate.id === query.issueId);
      if (!target) throw Object.assign(new Error(`${query.projectId ? "Project" : "Issue"} was not found.`), { code: "NOT_FOUND" });
      assertTeamAccess(actor, actor.workspaceId, target.teamId, "team.read");
    }
    if (query.viewId) await getView(actor, query.viewId);
    if (query.customerId && !demoCustomerEvidenceStore.customers.some((candidate) => candidate.id === query.customerId && candidate.workspaceId === actor.workspaceId)) {
      throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
    }
    return;
  }
  const prisma = getPrisma();
  if (query.projectId) {
    const project = await prisma.project.findFirst({ where: { id: query.projectId, workspaceId: actor.workspaceId, archivedAt: null }, select: { teamId: true } });
    if (!project) throw Object.assign(new Error("Project was not found."), { code: "NOT_FOUND" });
    assertTeamAccess(actor, actor.workspaceId, project.teamId, "team.read");
  }
  if (query.issueId) {
    const issue = await prisma.issue.findFirst({ where: { id: query.issueId, workspaceId: actor.workspaceId, archivedAt: null }, select: { teamId: true } });
    if (!issue) throw Object.assign(new Error("Issue was not found."), { code: "NOT_FOUND" });
    assertTeamAccess(actor, actor.workspaceId, issue.teamId, "team.read");
  }
  if (query.viewId) await getView(actor, query.viewId);
  if (query.customerId) {
    const customer = await prisma.customer.findFirst({ where: { id: query.customerId, workspaceId: actor.workspaceId }, select: { id: true } });
    if (!customer) throw Object.assign(new Error("Customer was not found."), { code: "NOT_FOUND" });
  }
}

function demoRows(actor: TransitionActor) {
  return {
    evidence: demoCustomerEvidenceStore.evidence.filter((row) => row.workspaceId === actor.workspaceId).map((row): EvidenceRow => ({
      ...row,
      customerId: row.customerId ?? null,
      requestId: row.requestId ?? null,
      sourceUrl: row.sourceUrl ?? null,
      sourceExternalId: row.sourceExternalId ?? null,
      retentionUntil: row.retentionUntil ?? null,
      confidence: row.confidence ?? null,
    })),
    customers: demoCustomerEvidenceStore.customers.filter((row) => row.workspaceId === actor.workspaceId).map((row): CustomerRow => ({
      ...row,
      segment: row.segment ?? null,
      retentionUntil: row.retentionUntil ?? null,
    })),
    requests: demoCustomerEvidenceStore.requests.filter((row) => row.workspaceId === actor.workspaceId).map((row): RequestRow => ({
      id: row.id,
      title: row.title,
      valueScore: row.valueScore ?? null,
      riskScore: row.riskScore ?? null,
      linkedIssueId: row.linkedIssueId ?? null,
      linkedProjectId: row.linkedProjectId ?? null,
    })),
    links: demoCustomerEvidenceStore.links.filter((row) => row.workspaceId === actor.workspaceId),
    opportunities: demoCustomerEvidenceStore.opportunities.filter((row) => row.workspaceId === actor.workspaceId),
  };
}

async function postgresRows(actor: TransitionActor) {
  const prisma = getPrisma();
  const [evidence, customers, requests, links, opportunities] = await Promise.all([
    prisma.evidence.findMany({ where: { workspaceId: actor.workspaceId }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 1_000 }),
    prisma.customer.findMany({ where: { workspaceId: actor.workspaceId }, select: { id: true, name: true, segment: true, consentClass: true, retentionClass: true, retentionUntil: true } }),
    prisma.customerRequest.findMany({ where: { workspaceId: actor.workspaceId }, select: { id: true, title: true, valueScore: true, riskScore: true, linkedIssueId: true, linkedProjectId: true } }),
    prisma.evidenceLink.findMany({ where: { workspaceId: actor.workspaceId }, orderBy: [{ targetType: "asc" }, { targetId: "asc" }, { evidenceId: "asc" }] }),
    prisma.opportunity.findMany({ where: { workspaceId: actor.workspaceId }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 500 }),
  ]);
  return {
    evidence: evidence as EvidenceRow[],
    customers: customers as CustomerRow[],
    requests: requests as RequestRow[],
    links: links as LinkRow[],
    opportunities: opportunities as OpportunityRow[],
  };
}

function contextEvidenceIds(query: CustomerInsightQuery, requests: RequestRow[], links: LinkRow[]) {
  const direct = new Set<string>();
  const target = targetFor(query);
  if (target.id && target.type !== "customer") {
    for (const link of links) {
      if (link.targetType === target.type && link.targetId === target.id) direct.add(link.evidenceId);
    }
  }
  if (query.projectId || query.issueId) {
    const requestIds = new Set(requests
      .filter((request) => query.projectId ? request.linkedProjectId === query.projectId : request.linkedIssueId === query.issueId)
      .map(({ id }) => id));
    return { direct, requestIds };
  }
  return { direct, requestIds: new Set<string>() };
}

async function queryRows(
  actor: TransitionActor,
  query: CustomerInsightQuery,
  options: { context: "contextual" | "aggregation"; audit: boolean },
) {
  assertCustomerEvidenceManager(actor);
  await authorizeTarget(actor, query);
  const rows = isCustomerEvidencePostgresMode() ? await postgresRows(actor) : demoRows(actor);
  const customers = new Map(rows.customers.map((customer) => [customer.id, customer]));
  const requests = new Map(rows.requests.map((request) => [request.id, request]));
  const { direct, requestIds } = contextEvidenceIds(query, rows.requests, rows.links);
  const hasContext = Boolean(query.projectId || query.viewId || query.issueId);
  const contextualEvidence = rows.evidence.filter((evidence) => {
    if (hasContext && !direct.has(evidence.id) && !(evidence.requestId && requestIds.has(evidence.requestId))) return false;
    if (query.customerId && evidence.customerId !== query.customerId) return false;
    if (query.sensitivity && evidence.sensitivity !== query.sensitivity) return false;
    if (query.reviewStatus && evidence.reviewStatus !== query.reviewStatus) return false;
    const customer = evidence.customerId ? customers.get(evidence.customerId) : null;
    if (query.segment && customer?.segment?.toLowerCase() !== query.segment.toLowerCase()) return false;
    return customerEvidencePrivacy({
      sensitivity: evidence.sensitivity as "internal" | "customer_approved" | "restricted",
      reviewStatus: evidence.reviewStatus,
      evidenceRetentionUntil: evidence.retentionUntil,
      customerRetentionUntil: customer?.retentionUntil,
      retentionClass: customer?.retentionClass,
    }, options.context, { includeInternal: query.includeInternal }).visible;
  });
  const visibleIds = new Set(contextualEvidence.map(({ id }) => id));
  const themes = rows.opportunities
    .map((opportunity) => ({ opportunity, evidenceIds: arrayOfStrings(opportunity.evidenceIds) }))
    .filter(({ opportunity, evidenceIds }) => (
      (!query.opportunityReviewStatus ? opportunity.reviewStatus === "accepted" : opportunity.reviewStatus === query.opportunityReviewStatus)
      && (!query.theme || `${opportunity.themeKey} ${opportunity.title}`.toLowerCase().includes(query.theme.toLowerCase()))
      && evidenceIds.some((id) => visibleIds.has(id))
    ));
  const themeIdsByEvidence = new Map<string, string[]>();
  for (const { opportunity, evidenceIds } of themes) {
    for (const evidenceId of evidenceIds) {
      themeIdsByEvidence.set(evidenceId, [...(themeIdsByEvidence.get(evidenceId) ?? []), opportunity.id]);
    }
  }
  const sliced = contextualEvidence.slice(0, query.pageSize);
  const evidence = sliced.map((item) => {
    const customer = item.customerId ? customers.get(item.customerId) ?? null : null;
    const request = item.requestId ? requests.get(item.requestId) ?? null : null;
    return {
      id: item.id,
      kind: item.kind,
      quote: item.quote,
      sourceUrl: item.sourceUrl,
      sourceSystem: item.sourceSystem,
      sourceExternalId: item.sourceExternalId,
      sensitivity: item.sensitivity,
      reviewStatus: item.reviewStatus,
      confidence: item.confidence,
      customer: customer ? { id: customer.id, name: customer.name, segment: customer.segment } : null,
      request: request ? { id: request.id, title: request.title, valueScore: request.valueScore, riskScore: request.riskScore } : null,
      links: rows.links.filter((link) => link.evidenceId === item.id).map((link) => ({ id: link.id, targetType: link.targetType, targetId: link.targetId })),
      themeIds: (themeIdsByEvidence.get(item.id) ?? []).sort(),
      createdAt: asIso(item.createdAt),
      updatedAt: asIso(item.updatedAt),
    };
  });
  const datasetVersion = customerEvidenceDatasetVersion(sliced.map((item): ThemeEvidence => ({
    id: item.id,
    kind: item.kind,
    quote: item.quote,
    sourceSystem: item.sourceSystem,
    sourceExternalId: item.sourceExternalId,
    customerId: item.customerId,
    updatedAt: item.updatedAt,
  })));
  if (options.audit && isCustomerEvidencePostgresMode()) {
    await getPrisma().auditEvent.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "customer.insights.read",
        resourceType: targetFor(query).type,
        resourceId: targetFor(query).id ?? actor.workspaceId,
        requestId: crypto.randomUUID(),
        metadata: {
          target: targetFor(query),
          evidenceCount: evidence.length,
          themeCount: themes.length,
          datasetVersion,
          includeInternal: query.includeInternal,
        },
      },
    });
  }
  return { evidence, themes: themes.map(({ opportunity }) => themeRecord(opportunity)), datasetVersion, sourceRows: sliced };
}

export async function queryCustomerInsights(actor: TransitionActor, raw: unknown, options: { audit?: boolean } = {}) {
  const query = customerInsightQuerySchema.parse(raw);
  const result = await queryRows(actor, query, { context: "contextual", audit: options.audit ?? true });
  return customerInsightResponseSchema.parse({
    target: targetFor(query),
    evidence: result.evidence,
    themes: result.themes,
    totalEvidence: result.evidence.length,
    totalThemes: result.themes.length,
    datasetVersion: result.datasetVersion,
    generatedAt: new Date().toISOString(),
    privacy: {
      policy: "manager_scoped_customer_evidence_v1",
      restrictedExcluded: true,
      expiredExcluded: true,
      internalIncluded: query.includeInternal,
    },
  });
}

function transactionHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function replay(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  idempotencyKey: string | undefined,
  hash: string,
) {
  if (!idempotencyKey) return null;
  const prior = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
  if (!prior) return null;
  if (prior.payloadHash !== hash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
  return JSON.parse(JSON.stringify(prior.response));
}

async function retain(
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

async function writeMutationEvidence(
  tx: Prisma.TransactionClient,
  actor: TransitionActor,
  requestId: string,
  eventType: string,
  resourceId: string,
  metadata: Record<string, unknown>,
) {
  const value = metadata as Prisma.InputJsonValue;
  await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType, newValue: value, requestId } });
  await tx.auditEvent.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, action: eventType, resourceType: "opportunity", resourceId, requestId, metadata: value } });
  await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType, aggregateType: "opportunity", aggregateId: resourceId, payload: value, deduplicationKey: `${eventType}:${resourceId}:${requestId}` } });
}

function aggregationQuery(input: CustomerInsightAggregationInput): CustomerInsightQuery {
  return customerInsightQuerySchema.parse({
    projectId: input.projectId,
    viewId: input.viewId,
    includeInternal: true,
    reviewStatus: "accepted",
    pageSize: 500,
  });
}

export async function aggregateCustomerThemes(
  actor: TransitionActor,
  raw: unknown,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = customerInsightAggregationSchema.parse(raw);
  const query = aggregationQuery(input);
  const selected = await queryRows(actor, query, { context: "aggregation", audit: false });
  const requestedIds = new Set(input.evidenceIds);
  const evidence = requestedIds.size
    ? selected.sourceRows.filter((row) => requestedIds.has(row.id))
    : selected.sourceRows;
  if (requestedIds.size && evidence.length !== requestedIds.size) {
    throw Object.assign(new Error("Every selected evidence record must be retained, accepted, non-restricted, and in the requested context."), { code: "VALIDATION_FAILED" });
  }
  if (!evidence.length) throw Object.assign(new Error("No eligible evidence is available for theme aggregation."), { code: "INSUFFICIENT_EVIDENCE" });
  const themeEvidence = evidence.map((item): ThemeEvidence => ({
    id: item.id,
    kind: item.kind,
    quote: item.quote,
    sourceSystem: item.sourceSystem,
    sourceExternalId: item.sourceExternalId,
    customerId: item.customerId,
    updatedAt: item.updatedAt,
  }));
  const datasetVersion = customerEvidenceDatasetVersion(themeEvidence);
  const candidates = clusterCustomerEvidence(themeEvidence);
  if (!isCustomerEvidencePostgresMode()) {
    const now = new Date().toISOString();
    const records = candidates.map((candidate): DemoOpportunityRecord => {
      const existing = demoCustomerEvidenceStore.opportunities.find((opportunity) => (
        opportunity.workspaceId === actor.workspaceId
        && opportunity.datasetVersion === datasetVersion
        && opportunity.modelVersion === input.modelVersion
        && opportunity.themeKey === candidate.themeKey
      ));
      if (existing) return existing;
      const row: DemoOpportunityRecord = {
        id: crypto.randomUUID(),
        workspaceId: actor.workspaceId,
        ...candidate,
        evidenceIds: candidate.evidenceIds,
        datasetVersion,
        modelVersion: input.modelVersion,
        extractorVersion: input.extractorVersion,
        promptReference: input.promptReference,
        inputReferences: [...input.inputReferences, ...candidate.evidenceIds.map((id) => `evidence:${id}`)],
        reviewStatus: "proposed",
        status: "proposed",
        createdBy: actor.userId,
        createdAt: now,
        updatedAt: now,
      };
      demoCustomerEvidenceStore.opportunities.push(row);
      for (const evidenceId of candidate.evidenceIds) {
        if (!demoCustomerEvidenceStore.links.some((link) => link.evidenceId === evidenceId && link.targetType === "opportunity" && link.targetId === row.id)) {
          demoCustomerEvidenceStore.links.push({
            id: crypto.randomUUID(),
            workspaceId: actor.workspaceId,
            evidenceId,
            targetType: "opportunity",
            targetId: row.id,
            createdBy: actor.userId,
            createdAt: now,
          });
        }
      }
      return row;
    });
    return customerThemeAggregationResponseSchema.parse({
      datasetVersion,
      modelVersion: input.modelVersion,
      extractorVersion: input.extractorVersion,
      promptReference: input.promptReference,
      evidenceCount: evidence.length,
      candidates: records.map(themeRecord),
    });
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = transactionHash({ input, datasetVersion, candidates });
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return customerThemeAggregationResponseSchema.parse(prior);
    const records = [];
    for (const candidate of candidates) {
      const row = await tx.opportunity.upsert({
        where: {
          workspaceId_datasetVersion_modelVersion_themeKey: {
            workspaceId: actor.workspaceId,
            datasetVersion,
            modelVersion: input.modelVersion,
            themeKey: candidate.themeKey,
          },
        },
        create: {
          workspaceId: actor.workspaceId,
          themeKey: candidate.themeKey,
          title: candidate.title,
          description: candidate.description,
          evidenceIds: candidate.evidenceIds as Prisma.InputJsonValue,
          datasetVersion,
          modelVersion: input.modelVersion,
          extractorVersion: input.extractorVersion,
          promptReference: input.promptReference,
          inputReferences: [...input.inputReferences, ...candidate.evidenceIds.map((id) => `evidence:${id}`)] as Prisma.InputJsonValue,
          confidence: candidate.confidence,
          createdBy: actor.userId,
        },
        update: {
          title: candidate.title,
          description: candidate.description,
          evidenceIds: candidate.evidenceIds as Prisma.InputJsonValue,
          extractorVersion: input.extractorVersion,
          promptReference: input.promptReference,
          inputReferences: [...input.inputReferences, ...candidate.evidenceIds.map((id) => `evidence:${id}`)] as Prisma.InputJsonValue,
          confidence: candidate.confidence,
        },
      });
      for (const evidenceId of candidate.evidenceIds) {
        await tx.evidenceLink.upsert({
          where: { evidenceId_targetType_targetId: { evidenceId, targetType: "opportunity", targetId: row.id } },
          create: { workspaceId: actor.workspaceId, evidenceId, targetType: "opportunity", targetId: row.id, createdBy: actor.userId },
          update: {},
        });
      }
      records.push(row);
    }
    const response = customerThemeAggregationResponseSchema.parse({
      datasetVersion,
      modelVersion: input.modelVersion,
      extractorVersion: input.extractorVersion,
      promptReference: input.promptReference,
      evidenceCount: evidence.length,
      candidates: records.map((row) => themeRecord(row as OpportunityRow)),
    });
    await writeMutationEvidence(tx, actor, requestId, "customer.themes.aggregated", records[0]!.id, {
      opportunityIds: records.map(({ id }) => id),
      datasetVersion,
      evidenceCount: evidence.length,
      modelVersion: input.modelVersion,
      extractorVersion: input.extractorVersion,
      promptReference: input.promptReference,
    });
    await retain(tx, actor, idempotencyKey, hash, response);
    return response;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function reviewCustomerTheme(
  actor: TransitionActor,
  opportunityId: string,
  raw: OpportunityReviewInput,
  requestId: string,
  idempotencyKey?: string,
) {
  assertCustomerEvidenceManager(actor);
  const input = opportunityReviewSchema.parse(raw);
  if (!isCustomerEvidencePostgresMode()) {
    const opportunity = demoCustomerEvidenceStore.opportunities.find((candidate) => candidate.id === opportunityId && candidate.workspaceId === actor.workspaceId);
    if (!opportunity) throw Object.assign(new Error("Customer theme was not found."), { code: "NOT_FOUND" });
    const now = new Date().toISOString();
    Object.assign(opportunity, { reviewStatus: input.decision, status: input.decision, reviewedBy: actor.userId, reviewedAt: now, reviewReason: input.reason, updatedAt: now });
    return themeRecord(opportunity);
  }
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const hash = transactionHash({ opportunityId, input });
    const prior = await replay(tx, actor, idempotencyKey, hash);
    if (prior) return customerThemeReviewResponseSchema.parse(prior);
    const existing = await tx.opportunity.findFirst({ where: { id: opportunityId, workspaceId: actor.workspaceId } });
    if (!existing) throw Object.assign(new Error("Customer theme was not found."), { code: "NOT_FOUND" });
    if (input.decision === "accepted") {
      const evidenceIds = arrayOfStrings(existing.evidenceIds);
      const evidence = await tx.evidence.findMany({ where: { workspaceId: actor.workspaceId, id: { in: evidenceIds }, reviewStatus: "accepted" } });
      const customers = await tx.customer.findMany({ where: { workspaceId: actor.workspaceId, id: { in: evidence.flatMap((row) => row.customerId ? [row.customerId] : []) } } });
      const customersById = new Map(customers.map((customer) => [customer.id, customer]));
      const approved = evidence.filter((row) => {
        const customer = row.customerId ? customersById.get(row.customerId) : null;
        return customerEvidencePrivacy({
          sensitivity: row.sensitivity as "internal" | "customer_approved" | "restricted",
          reviewStatus: row.reviewStatus,
          evidenceRetentionUntil: row.retentionUntil,
          customerRetentionUntil: customer?.retentionUntil,
          retentionClass: customer?.retentionClass,
        }, "contextual").visible;
      });
      if (!approved.length) {
        throw Object.assign(new Error("A theme needs at least one retained, accepted, customer-approved evidence record before acceptance."), { code: "VALIDATION_FAILED" });
      }
    }
    const row = await tx.opportunity.update({
      where: { id: opportunityId },
      data: {
        reviewStatus: input.decision,
        status: input.decision,
        reviewedBy: actor.userId,
        reviewedAt: new Date(),
        reviewReason: input.reason,
      },
    });
    const response = themeRecord(row as OpportunityRow);
    await writeMutationEvidence(tx, actor, requestId, "customer.theme.reviewed", row.id, {
      opportunityId: row.id,
      decision: input.decision,
      reason: input.reason,
      datasetVersion: row.datasetVersion,
    });
    await retain(tx, actor, idempotencyKey, hash, response);
    return response;
  });
}

function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return `"${text.replaceAll("\"", "\"\"")}"`;
}

export async function exportCustomerInsightsCsv(actor: TransitionActor, raw: unknown) {
  const query = customerInsightQuerySchema.parse({ ...(raw as Record<string, unknown>), includeInternal: false });
  const result = await queryCustomerInsights(actor, query, { audit: false });
  const themeById = new Map(result.themes.map((theme) => [theme.id, theme.title]));
  const header = [
    "Evidence ID", "Themes", "Customer", "Segment", "Kind", "Quote", "Source system", "Source external ID",
    "Source URL", "Confidence", "Created at", "Dataset version",
  ];
  const lines = result.evidence.map((evidence) => [
    evidence.id,
    evidence.themeIds.map((id) => themeById.get(id) ?? id).join("; "),
    evidence.customer?.name,
    evidence.customer?.segment,
    evidence.kind,
    evidence.quote,
    evidence.sourceSystem,
    evidence.sourceExternalId,
    evidence.sourceUrl,
    evidence.confidence,
    evidence.createdAt,
    result.datasetVersion,
  ].map(csvCell).join(","));
  if (isCustomerEvidencePostgresMode()) {
    await getPrisma().auditEvent.create({
      data: {
        workspaceId: actor.workspaceId,
        actorId: actor.userId,
        action: "customer.insights.exported",
        resourceType: result.target.type,
        resourceId: result.target.id ?? actor.workspaceId,
        requestId: crypto.randomUUID(),
        metadata: { evidenceCount: result.totalEvidence, datasetVersion: result.datasetVersion },
      },
    });
  }
  return {
    filename: `curve-customer-insights-${result.datasetVersion.slice(0, 10)}.csv`,
    content: [header.map(csvCell).join(","), ...lines].join("\n"),
    total: result.totalEvidence,
    datasetVersion: result.datasetVersion,
  };
}
