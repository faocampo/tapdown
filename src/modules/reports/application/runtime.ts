import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { getPrisma } from "@/lib/db";
import { assertTeamAccess } from "@/lib/auth/authorization";
import type { TransitionActor } from "@/modules/kanban/domain/types";
import { reportApprovalSchema, reportDeliverySchema, reportSnapshotSchema, type ReportSnapshotInput } from "./schemas";
import { reportNarrativeSchema, validateReportNarrative, type ReportNarrativeInput } from "./narrative";
import { renderReportHtml, renderReportPdf } from "./render";
import { findValidIdempotencyReplay, idempotencyRetentionUntil } from "@/lib/idempotency";
import { queryIssueViewScope } from "@/modules/work/application/views-runtime";
const isPostgresMode = () => process.env.KANBAN_PERSISTENCE_MODE === "postgres";
function manager(actor: TransitionActor) { if (actor.role !== "admin" && actor.role !== "manager") throw Object.assign(new Error("A manager or administrator is required."), { code: "FORBIDDEN" }); }
export async function createReportSnapshot(actor: TransitionActor, raw: ReportSnapshotInput, requestId: string, idempotencyKey?: string) {
  manager(actor);
  const parsed = reportSnapshotSchema.parse(raw);
  if (parsed.teamId) assertTeamAccess(actor, actor.workspaceId, parsed.teamId, "team.read");
  const scope = parsed.savedViewId ? await queryIssueViewScope(actor, parsed.savedViewId) : null;
  if (parsed.teamId && scope && scope.view.definition.scope.teamId !== parsed.teamId) throw Object.assign(new Error("The report team and saved-view scope do not match."), { code: "FORBIDDEN" });
  const input = {
    ...parsed,
    datasetVersion: scope?.datasetVersion ?? parsed.datasetVersion!,
    sourceData: scope ? {
      savedView: {
        id: scope.view.id,
        version: scope.view.version,
        filterHash: scope.filterHash,
        issueIds: scope.issueIds,
        total: scope.total,
        items: scope.items,
      },
    } : parsed.sourceData!,
  };
  const sourceHash = createHash("sha256").update(JSON.stringify({ datasetVersion: input.datasetVersion, sourceData: input.sourceData })).digest("hex");
  if (!isPostgresMode()) return { id: crypto.randomUUID(), workspaceId: actor.workspaceId, ...input, sourceHash, status: "draft" };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    if (idempotencyKey) {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const row = await tx.reportSnapshot.create({ data: { workspaceId: actor.workspaceId, teamId: input.teamId, audience: input.audience, datasetVersion: input.datasetVersion, sourceData: input.sourceData as Prisma.InputJsonValue, createdBy: actor.userId } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "report.snapshot.created", newValue: { reportId: row.id, datasetVersion: input.datasetVersion, sourceHash, savedViewId: input.savedViewId }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return row;
  });
}
export async function listReportSnapshots(actor: TransitionActor) { if (!isPostgresMode()) return []; return getPrisma().reportSnapshot.findMany({ where: { workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, orderBy: { createdAt: "desc" }, take: 100 }); }
export async function decideReport(actor: TransitionActor, reportId: string, raw: unknown, requestId: string, idempotencyKey?: string) { manager(actor); const decision = reportApprovalSchema.parse(raw); if (!isPostgresMode()) return { reportId, status: decision.decision }; const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const payloadHash = createHash("sha256").update(JSON.stringify({ reportId, decision })).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const report = await tx.reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId } }); if (!report) throw Object.assign(new Error("Report snapshot was not found."), { code: "NOT_FOUND" }); if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "team.read"); const approval = await tx.reportApproval.create({ data: { workspaceId: actor.workspaceId, reportId, status: decision.decision, decidedBy: actor.userId, decidedAt: new Date(), reason: decision.reason } }); await tx.reportSnapshot.update({ where: { id: reportId }, data: { status: decision.decision === "approved" ? "approved" : "rejected", redactionStatus: decision.decision === "approved" ? "approved" : "pending" } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "report.snapshot.decided", newValue: { reportId, decision: decision.decision, reason: decision.reason }, requestId } }); if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(approval)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return approval; }); }
export async function queueReportDelivery(actor: TransitionActor, reportId: string, raw: unknown, requestId: string, commandIdempotencyKey?: string) { manager(actor); const input = reportDeliverySchema.parse(raw); if (!isPostgresMode()) return { id: crypto.randomUUID(), reportId, channel: input.channel, recipient: input.recipient, status: "queued" }; const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const payloadHash = createHash("sha256").update(JSON.stringify({ reportId, input })).digest("hex"); if (commandIdempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandIdempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const report = await tx.reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, status: "approved", redactionStatus: "approved" } }); if (!report) throw Object.assign(new Error("Only an approved, redacted report can be delivered."), { code: "CONFLICT" }); if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver"); const deliveryIdempotencyKey = createHash("sha256").update(`${reportId}:${input.channel}:${input.recipient}`).digest("hex"); const delivery = await tx.reportDelivery.upsert({ where: { idempotencyKey: deliveryIdempotencyKey }, create: { workspaceId: actor.workspaceId, reportId, channel: input.channel, recipient: input.recipient, idempotencyKey: deliveryIdempotencyKey }, update: {} }); await tx.outboxEvent.upsert({ where: { deduplicationKey: `report-delivery:${delivery.id}` }, create: { workspaceId: actor.workspaceId, eventType: "report.delivery.queued", aggregateType: "report_delivery", aggregateId: delivery.id, payload: { reportId, deliveryId: delivery.id, channel: input.channel, recipient: input.recipient }, deduplicationKey: `report-delivery:${delivery.id}` }, update: {} }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "report.delivery.queued", newValue: { reportId, deliveryId: delivery.id, channel: input.channel }, requestId } }); if (commandIdempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: commandIdempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(delivery)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return delivery; }); }

export async function listReportDeliveries(actor: TransitionActor, reportId: string) {
  if (!isPostgresMode()) return [];
  const prisma = getPrisma();
  const report = await prisma.reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, select: { id: true, teamId: true } });
  if (!report) throw Object.assign(new Error("Report snapshot was not found."), { code: "NOT_FOUND" });
  if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver");
  return prisma.reportDelivery.findMany({ where: { workspaceId: actor.workspaceId, reportId }, orderBy: { createdAt: "desc" }, take: 100 });
}

export async function retryReportDelivery(actor: TransitionActor, reportId: string, deliveryId: string, requestId: string, idempotencyKey?: string) {
  manager(actor);
  if (!isPostgresMode()) return { id: deliveryId, reportId, status: "queued" };
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payloadHash = createHash("sha256").update(JSON.stringify({ reportId, deliveryId })).digest("hex");
    if (idempotencyKey) {
      const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey });
      if (replay) {
        if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" });
        return JSON.parse(JSON.stringify(replay.response));
      }
    }
    const delivery = await tx.reportDelivery.findFirst({ where: { id: deliveryId, reportId, workspaceId: actor.workspaceId } });
    if (!delivery) throw Object.assign(new Error("Report delivery was not found."), { code: "NOT_FOUND" });
    const report = await tx.reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, status: "approved", redactionStatus: "approved" }, select: { teamId: true } });
    if (!report) throw Object.assign(new Error("Only an approved, redacted report can be delivered."), { code: "CONFLICT" });
    if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver");
    if (delivery.status !== "needs_provider" && delivery.status !== "failed") throw Object.assign(new Error("Only failed or provider-blocked deliveries can be retried."), { code: "CONFLICT" });
    const updated = await tx.reportDelivery.update({ where: { id: delivery.id }, data: { status: "queued", providerResponse: { status: "queued", retryOf: delivery.status, retryRequestedAt: new Date().toISOString() } as Prisma.InputJsonValue } });
    const deduplicationKey = `report-delivery-retry:${delivery.id}:${idempotencyKey ?? requestId}`;
    await tx.outboxEvent.create({ data: { workspaceId: actor.workspaceId, eventType: "report.delivery.queued", aggregateType: "report_delivery", aggregateId: delivery.id, payload: { reportId, deliveryId: delivery.id, channel: delivery.channel, recipient: delivery.recipient, retry: true }, deduplicationKey } });
    await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "report.delivery.retried", newValue: { reportId, deliveryId: delivery.id, previousStatus: delivery.status }, requestId } });
    if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(updated)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } });
    return updated;
  });
}

export async function attachReportNarrative(actor: TransitionActor, reportId: string, raw: ReportNarrativeInput, requestId: string, idempotencyKey?: string) { manager(actor); const input = reportNarrativeSchema.parse(raw); if (!isPostgresMode()) { const validation = validateReportNarrative({}, input); if (!validation.valid) throw Object.assign(new Error(validation.errors.join(" ")), { code: "VALIDATION_FAILED", details: validation.errors }); return { reportId, narrative: input, validation }; } const prisma = getPrisma(); return prisma.$transaction(async (tx) => { const payloadHash = createHash("sha256").update(JSON.stringify({ reportId, input })).digest("hex"); if (idempotencyKey) { const replay = await findValidIdempotencyReplay(tx, { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey }); if (replay) { if (replay.payloadHash !== payloadHash) throw Object.assign(new Error("The idempotency key was already used with a different request."), { code: "CONFLICT" }); return JSON.parse(JSON.stringify(replay.response)); } } const report = await tx.reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, status: "draft" } }); if (!report) throw Object.assign(new Error("Only a draft report can receive a narrative."), { code: "CONFLICT" }); if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver"); const sourceData = (report.sourceData && typeof report.sourceData === "object" && !Array.isArray(report.sourceData) ? report.sourceData : {}) as Record<string, unknown>; const validation = validateReportNarrative(sourceData, input); if (!validation.valid) throw Object.assign(new Error(validation.errors.join(" ")), { code: "VALIDATION_FAILED", details: validation.errors }); const renderInput = { title: `${report.audience} report`, audience: report.audience, datasetVersion: report.datasetVersion, narrative: input }; const rendered = renderReportHtml(renderInput); const renderedPdf = renderReportPdf(renderInput); await tx.reportSection.deleteMany({ where: { reportId, workspaceId: actor.workspaceId } }); await tx.reportSource.deleteMany({ where: { reportId, workspaceId: actor.workspaceId } }); await tx.reportSection.createMany({ data: input.sections.map((section, position) => ({ workspaceId: actor.workspaceId, reportId, heading: section.heading, body: section.body, position, citations: section.citations as Prisma.InputJsonValue, metrics: section.metrics as Prisma.InputJsonValue })) }); await tx.reportSource.createMany({ data: input.sources.map((source) => ({ workspaceId: actor.workspaceId, reportId, sourceType: source.sourceType, sourceId: source.sourceId, sourceUrl: source.sourceUrl, label: source.label })) }); const updated = await tx.reportSnapshot.update({ where: { id: reportId }, data: { narrative: input as Prisma.InputJsonValue, renderedUri: `/api/v1/reports/${reportId}/preview`, renderedHash: rendered.checksum, renderedPdfUri: `/api/v1/reports/${reportId}/preview?format=pdf`, renderedPdfHash: renderedPdf.checksum } }); await tx.activity.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, eventType: "report.narrative.attached", newValue: { reportId, sections: input.sections.length, sources: input.sources.length, renderedHash: rendered.checksum, renderedPdfHash: renderedPdf.checksum }, requestId } }); const response = { report: updated, validation, renderedHash: rendered.checksum, renderedPdfHash: renderedPdf.checksum }; if (idempotencyKey) await tx.idempotencyKey.create({ data: { workspaceId: actor.workspaceId, actorId: actor.userId, keyHash: idempotencyKey, payloadHash, response: JSON.parse(JSON.stringify(response)) as Prisma.InputJsonValue, expiresAt: idempotencyRetentionUntil() } }); return response; }); }

export async function getReportPreview(actor: TransitionActor, reportId: string) {
  if (!isPostgresMode()) throw Object.assign(new Error("Report previews require Postgres persistence."), { code: "NOT_CONFIGURED" });
  const report = await getPrisma().reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, select: { id: true, teamId: true, audience: true, datasetVersion: true, narrative: true, status: true } });
  if (!report) throw Object.assign(new Error("Report snapshot was not found."), { code: "NOT_FOUND" });
  if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver");
  const narrative = report.narrative && typeof report.narrative === "object" && !Array.isArray(report.narrative) ? report.narrative as unknown as ReportNarrativeInput : null;
  if (!narrative) throw Object.assign(new Error("Report narrative is not available."), { code: "CONFLICT" });
  return { reportId: report.id, status: report.status, ...renderReportHtml({ title: `${report.audience} report`, audience: report.audience, datasetVersion: report.datasetVersion, narrative }) };
}

export async function getReportPdf(actor: TransitionActor, reportId: string) {
  if (!isPostgresMode()) throw Object.assign(new Error("Report previews require Postgres persistence."), { code: "NOT_CONFIGURED" });
  const report = await getPrisma().reportSnapshot.findFirst({ where: { id: reportId, workspaceId: actor.workspaceId, OR: [{ teamId: null }, { teamId: { in: actor.teamIds } }] }, select: { id: true, teamId: true, audience: true, datasetVersion: true, narrative: true, status: true } });
  if (!report) throw Object.assign(new Error("Report snapshot was not found."), { code: "NOT_FOUND" });
  if (report.teamId) assertTeamAccess(actor, actor.workspaceId, report.teamId, "report.deliver");
  const narrative = report.narrative && typeof report.narrative === "object" && !Array.isArray(report.narrative) ? report.narrative as unknown as ReportNarrativeInput : null;
  if (!narrative) throw Object.assign(new Error("Report narrative is not available."), { code: "CONFLICT" });
  return { reportId: report.id, status: report.status, ...renderReportPdf({ title: `${report.audience} report`, audience: report.audience, datasetVersion: report.datasetVersion, narrative }) };
}

export async function markReportDeliveryNeedsProvider(workspaceId: string, deliveryId: string, reason = "No approved Slack or email provider is configured for this worker.") {
  if (!isPostgresMode()) return { status: "persistence_disabled", deliveryId } as const;
  const updated = await getPrisma().reportDelivery.updateMany({ where: { id: deliveryId, workspaceId, status: "queued" }, data: { status: "needs_provider", providerResponse: { status: "needs_provider", reason } as Prisma.InputJsonValue } });
  return { status: updated.count ? "needs_provider" : "already_processed", deliveryId } as const;
}
