import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { PrismaClient } from "@/generated/prisma/client";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("MIGRATION_TEST_DATABASE_URL is required.");
const target = new URL(adminUrl);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_migration_test")) {
  throw new Error("Worker integration tests require a localhost database whose name ends with _migration_test.");
}

const workerRole = "curve_worker_test";
const workerPassword = `curve-worker-${randomUUID()}`;
const workerUrl = new URL(adminUrl);
workerUrl.username = workerRole;
workerUrl.password = workerPassword;

Object.assign(process.env, {
  NODE_ENV: "test",
  CURVE_RUNTIME_ROLE: "worker",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  DATABASE_URL_WORKER: workerUrl.toString(),
});

const admin = new Pool({ connectionString: adminUrl, max: 20 });
const runId = randomUUID();
const workspaceId = randomUUID();
const userId = randomUUID();
const workflowId = randomUUID();
const teamId = randomUUID();
const queueStateId = randomUUID();
const activeStateId = randomUUID();
const doneStateId = randomUUID();
const policyId = randomUUID();
const limitId = randomUUID();
const deliveredIssueId = randomUUID();
const activeIssueId = randomUUID();
const deliveredRunId = randomUUID();
const activeRunId = randomUUID();
const statePolicyIds = [randomUUID(), randomUUID(), randomUUID()];
const sleId = randomUUID();
const transitionIds = [randomUUID(), randomUUID(), randomUUID()];
const blockId = randomUUID();
const overrideId = randomUUID();
const deduplicationPrefix = `worker-integration:${runId}:`;

async function insertEvent(input: {
  key: string;
  type?: string;
  status?: "pending" | "processing";
  attempts?: number;
  leasedUntil?: Date;
  leaseOwner?: string;
  aggregateId?: string;
  payload?: Record<string, unknown>;
}) {
  const eventId = randomUUID();
  const result = await admin.query<{ id: string }>(
    `
      insert into public.outbox_events (
        id,
        workspace_id,
        event_type,
        aggregate_type,
        aggregate_id,
        payload,
        status,
        attempts,
        leased_until,
        lease_owner,
        deduplication_key
      )
      values ($1, $2, $3, 'worker_integration', $4, $5::jsonb, $6, $7, $8, $9, $10)
      returning id::text
    `,
    [
      eventId,
      workspaceId,
      input.type ?? "search.index",
      input.aggregateId ?? input.key,
      JSON.stringify(input.payload ?? {}),
      input.status ?? "pending",
      input.attempts ?? 0,
      input.leasedUntil ?? null,
      input.leaseOwner ?? null,
      `${deduplicationPrefix}${input.key}`,
    ],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new Error("The worker integration event was not created.");
  return id;
}

async function seedMetricEvidence() {
  const committedAt = new Date("2026-03-08T06:00:00.000Z");
  const deliveredAt = new Date("2026-03-09T05:00:00.000Z");
  const activeCommittedAt = new Date("2026-03-09T06:00:00.000Z");
  await admin.query("update public.workspaces set timezone = 'America/New_York', updated_at = $2 where id = $1", [workspaceId, new Date("2026-03-10T12:00:00.000Z")]);
  await admin.query(
    "insert into public.users (id, email, display_name, created_at, updated_at) values ($1, $2, 'Metric Worker', $3, $3)",
    [userId, `metric-worker-${runId}@curve.local`, new Date("2026-03-01T00:00:00.000Z")],
  );
  await admin.query("insert into public.memberships (workspace_id, user_id, role, status) values ($1, $2, 'admin', 'active')", [workspaceId, userId]);
  await admin.query("insert into public.workflows (id, workspace_id, name) values ($1, $2, $3)", [workflowId, workspaceId, `Metric workflow ${runId}`]);
  await admin.query(
    `insert into public.workflow_states (id, workflow_id, name, position, category, color) values
      ($1, $4, 'Ready', 1, 'unstarted', '#64748b'),
      ($2, $4, 'Active', 2, 'started', '#2563eb'),
      ($3, $4, 'Done', 3, 'completed', '#16a34a')`,
    [queueStateId, activeStateId, doneStateId, workflowId],
  );
  await admin.query(
    "insert into public.teams (id, workspace_id, workflow_id, key, name, color) values ($1, $2, $3, $4, 'Metric team', '#2563eb')",
    [teamId, workspaceId, workflowId, `metric-${runId}`],
  );
  await admin.query("insert into public.team_memberships (team_id, user_id, role) values ($1, $2, 'manager')", [teamId, userId]);
  await admin.query(
    `insert into public.kanban_policies (
      id, workspace_id, workflow_id, version, status, commitment_state_id, delivery_state_id,
      working_agreement, created_by, published_by, created_at, updated_at, published_at, effective_at
    ) values ($1, $2, $3, 1, 'observing', $4, $5, 'Pull when capacity is available.', $6, $6, $7, $7, $7, $7)`,
    [policyId, workspaceId, workflowId, activeStateId, doneStateId, userId, new Date("2026-03-01T00:00:00.000Z")],
  );
  await admin.query(
    `insert into public.kanban_state_policies (
      id, workspace_id, policy_id, state_id, flow_kind, entry_policy, exit_policy, pull_policy, blocking_policy, completion_policy
    ) values
      ($1, $4, $5, $6, 'queue', 'Ready', 'Capacity', 'Rank order', 'Escalate', 'Pulled'),
      ($2, $4, $5, $7, 'active', 'Capacity', 'Done', 'Oldest first', 'Escalate', 'Validated'),
      ($3, $4, $5, $8, 'finished', 'Delivered', 'None', 'None', 'None', 'Delivered')`,
    [...statePolicyIds, workspaceId, policyId, queueStateId, activeStateId, doneStateId],
  );
  await admin.query(
    "insert into public.kanban_sles (id, workspace_id, policy_id, target_probability, target_seconds) values ($1, $2, $3, 85, 86400)",
    [sleId, workspaceId, policyId],
  );
  await admin.query(
    "insert into public.kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, allow_override) values ($1, $2, $3, 'Active capacity', 1, 'state', true)",
    [limitId, workspaceId, policyId],
  );
  await admin.query(
    "insert into public.kanban_wip_limit_states (workspace_id, limit_id, state_id) values ($1, $2, $3)",
    [workspaceId, limitId, activeStateId],
  );
  await admin.query(
    `insert into public.issues (
      id, workspace_id, team_id, state_id, creator_id, number, identifier, title, search_text,
      priority, class_of_service, current_state_entered_at, committed_at, delivered_at, version, created_at, updated_at
    ) values
      ($1, $3, $4, $5, $6, 1, 'MET-1', 'Delivered metric evidence', 'Delivered metric evidence', 'high', 'standard', $7, $8, $7, 3, $9, $7),
      ($2, $3, $4, $10, $6, 2, 'MET-2', 'Active metric evidence', 'Active metric evidence', 'high', 'standard', $11, $11, null, 2, $12, $13)`,
    [
      deliveredIssueId,
      activeIssueId,
      workspaceId,
      teamId,
      doneStateId,
      userId,
      deliveredAt,
      committedAt,
      new Date("2026-03-07T14:00:00.000Z"),
      activeStateId,
      activeCommittedAt,
      new Date("2026-03-08T14:00:00.000Z"),
      new Date("2026-03-10T10:00:00.000Z"),
    ],
  );
  await admin.query(
    `insert into public.issue_flow_runs (
      id, workspace_id, issue_id, team_id, workflow_id, policy_id, sequence, committed_at,
      delivered_at, cycle_time_seconds, blocked_time_seconds, class_of_service, data_quality, created_at
    ) values
      ($1, $3, $4, $5, $6, $7, 1, $8, $9, 82800, 7200, 'standard', 'exact', $8),
      ($2, $3, $10, $5, $6, $7, 1, $11, null, null, 0, 'standard', 'exact', $11)`,
    [deliveredRunId, activeRunId, workspaceId, deliveredIssueId, teamId, workflowId, policyId, committedAt, deliveredAt, activeIssueId, activeCommittedAt],
  );
  await admin.query("update public.issues set active_flow_run_id = $2 where id = $1", [activeIssueId, activeRunId]);
  await admin.query(
    `insert into public.issue_state_transitions (
      id, workspace_id, issue_id, flow_run_id, from_state_id, to_state_id, actor_id, occurred_at,
      expected_version, request_id, data_quality
    ) values
      ($1, $4, $5, $6, $7, $8, $9, $10, 1, $11, 'exact'),
      ($2, $4, $5, $6, $8, $12, $9, $13, 2, $14, 'exact'),
      ($3, $4, $15, $16, $7, $8, $9, $17, 1, $18, 'exact')`,
    [
      ...transitionIds,
      workspaceId,
      deliveredIssueId,
      deliveredRunId,
      queueStateId,
      activeStateId,
      userId,
      committedAt,
      `metric-transition-${runId}-1`,
      doneStateId,
      deliveredAt,
      `metric-transition-${runId}-2`,
      activeIssueId,
      activeRunId,
      activeCommittedAt,
      `metric-transition-${runId}-3`,
    ],
  );
  await admin.query(
    `insert into public.issue_blocks (
      id, workspace_id, issue_id, category, reason, owner_id, started_at, resolved_at, resolution
    ) values ($1, $2, $3, 'dependency', 'External dependency', $4, $5, $6, 'Resolved')`,
    [blockId, workspaceId, deliveredIssueId, userId, new Date("2026-03-08T10:00:00.000Z"), new Date("2026-03-08T12:00:00.000Z")],
  );
  await admin.query(
    `insert into public.wip_limit_overrides (
      id, workspace_id, limit_id, issue_id, actor_id, reason, created_at, expires_at
    ) values ($1, $2, $3, $4, $5, 'Incident response', $6, $7)`,
    [overrideId, workspaceId, limitId, activeIssueId, userId, new Date("2026-03-09T06:00:00.000Z"), new Date("2026-03-10T09:00:00.000Z")],
  );
}

async function main() {
  let prisma: PrismaClient | undefined;
  try {
    await admin.query(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = '${workerRole}') then
          create role ${workerRole} login superuser;
        end if;
      end
      $$;
    `);
    await admin.query(`alter role ${workerRole} with login superuser password '${workerPassword}'`);
    await admin.query("delete from public.outbox_events");
    await admin.query(
      "insert into public.workspaces (id, slug, name, timezone, updated_at) values ($1, $2, 'Worker integration', 'UTC', now()) on conflict (id) do nothing",
      [workspaceId, `worker-${runId}`],
    );

    const [{ getPrisma }, { completeOutboxClaim, pollOutboxOnce }] = await Promise.all([
      import("@/lib/db"),
      import("../workers/outbox"),
    ]);
    prisma = getPrisma();
    const quiet = () => undefined;

    const crashEventId = await insertEvent({ key: "crash-reclaim" });
    const firstClaim = await admin.query<{ id: string; lease_owner: string; attempts: number }>(
      "select id::text, lease_owner, attempts from public.claim_outbox_events($1, 1, 5, 8)",
      ["worker-crashed"],
    );
    if (firstClaim.rows[0]?.id !== crashEventId || firstClaim.rows[0]?.lease_owner !== "worker-crashed") {
      throw new Error("The first worker did not acquire the crash/reclaim fixture.");
    }
    await admin.query("update public.outbox_events set leased_until = now() - interval '1 second' where id = $1", [crashEventId]);
    const reclaimed = await pollOutboxOnce("worker-recovery", {
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    });
    if (reclaimed !== 1) throw new Error("The recovery worker did not reclaim exactly one expired event.");
    if (await completeOutboxClaim(prisma, crashEventId, "worker-crashed")) {
      throw new Error("A stale worker completed an event after its lease was reclaimed.");
    }
    const recovered = await admin.query<{ status: string; attempts: number; lease_owner: string | null }>(
      "select status::text, attempts, lease_owner from public.outbox_events where id = $1",
      [crashEventId],
    );
    if (recovered.rows[0]?.status !== "completed" || recovered.rows[0]?.attempts !== 2 || recovered.rows[0]?.lease_owner !== null) {
      throw new Error("The reclaimed event did not complete exactly once under the recovery owner.");
    }

    const mixedTypes = ["search.index", "progress.recalculate", "gitlab.event", "ai.proposal", "command.audit.recorded"];
    await Promise.all(Array.from({ length: 100 }, (_, index) => insertEvent({
      key: `contended-${index}`,
      type: mixedTypes[index % mixedTypes.length],
    })));
    const processed = await Promise.all(Array.from({ length: 10 }, (_, index) => pollOutboxOnce(`worker-${index}`, {
      batchSize: 20,
      concurrency: 4,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    })));
    if (processed.reduce((sum, count) => sum + count, 0) !== 100) {
      throw new Error("Ten workers did not claim the complete mixed batch exactly once.");
    }
    const contention = await admin.query<{ total: number; completed: number; attempted_once: number }>(
      `
        select
          count(*)::integer as total,
          count(*) filter (where status = 'completed')::integer as completed,
          count(*) filter (where attempts = 1)::integer as attempted_once
        from public.outbox_events
        where deduplication_key like $1
          and aggregate_id like 'contended-%'
      `,
      [`${deduplicationPrefix}%`],
    );
    if (
      contention.rows[0]?.total !== 100
      || contention.rows[0]?.completed !== 100
      || contention.rows[0]?.attempted_once !== 100
    ) throw new Error("Concurrent workers duplicated or omitted a mixed-batch completion.");

    const exhaustedId = await insertEvent({
      key: "exhausted",
      status: "processing",
      attempts: 8,
      leasedUntil: new Date(Date.now() - 1_000),
      leaseOwner: "worker-crashed",
    });
    const exhaustedClaim = await admin.query<{ id: string }>(
      "select id::text from public.claim_outbox_events($1, 1, 30, 8)",
      ["worker-after-exhaustion"],
    );
    if (exhaustedClaim.rows.some((row) => row.id === exhaustedId)) throw new Error("An exhausted event was reclaimed.");
    const exhausted = await admin.query<{ status: string; lease_owner: string | null; last_error: string | null }>(
      "select status::text, lease_owner, last_error from public.outbox_events where id = $1",
      [exhaustedId],
    );
    if (
      exhausted.rows[0]?.status !== "dead_letter"
      || exhausted.rows[0]?.lease_owner !== null
      || exhausted.rows[0]?.last_error !== "Worker lease expired after maximum attempts."
    ) throw new Error("An exhausted crashed event did not become a visible dead letter.");

    await seedMetricEvidence();
    const projectionEventId = await insertEvent({
      key: "metric-rebuild",
      type: "kanban.issue.transitioned",
      aggregateId: activeIssueId,
      payload: {
        issueId: activeIssueId,
        teamId,
        workflowId,
        occurredAt: "2026-03-09T06:00:00.000Z",
        delivered: false,
      },
    });
    const metricProjectionCount = await pollOutboxOnce("worker-metric-projection", {
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    });
    if (metricProjectionCount !== 1) throw new Error("The evidence projection event was not processed.");
    const canonicalMetrics = async () => (await admin.query(
      `select
        reporting_date::text as reporting_date,
        state_id::text as state_id,
        class_of_service::text as class_of_service,
        end_of_day_wip,
        arrivals,
        commitments,
        deliveries,
        cancellations,
        blocked_items,
        accumulated_blocked_seconds,
        data_quality::text as data_quality,
        last_observed_at
      from public.kanban_metric_daily
      where workspace_id = $1 and team_id = $2 and workflow_id = $3
      order by reporting_date, state_id, class_of_service`,
      [workspaceId, teamId, workflowId],
    )).rows;
    const firstMetricProjection = await canonicalMetrics();
    await admin.query(
      "update public.outbox_events set status = 'pending', attempts = 0, available_at = now(), processed_at = null, leased_until = null, lease_owner = null where id = $1",
      [projectionEventId],
    );
    await pollOutboxOnce("worker-metric-replay", {
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    });
    const replayedMetricProjection = await canonicalMetrics();
    if (JSON.stringify(replayedMetricProjection) !== JSON.stringify(firstMetricProjection)) {
      throw new Error("Replaying the same transition changed canonical daily metric rows.");
    }
    const totalDeliveries = firstMetricProjection.reduce((sum, row) => sum + Number(row.deliveries), 0);
    const totalArrivals = firstMetricProjection.reduce((sum, row) => sum + Number(row.arrivals), 0);
    const totalBlockedSeconds = firstMetricProjection.reduce((sum, row) => sum + Number(row.accumulated_blocked_seconds), 0);
    if (totalDeliveries !== 1 || totalArrivals !== 2 || totalBlockedSeconds !== 7_200) {
      throw new Error(`Daily evidence did not reconcile: deliveries=${totalDeliveries}, arrivals=${totalArrivals}, blocked=${totalBlockedSeconds}.`);
    }

    const { PostgresKanbanRepository } = await import("@/modules/kanban/infrastructure/postgres-repository");
    const repository = new PostgresKanbanRepository();
    const actor = { userId, workspaceId, role: "admin" as const, teamIds: [teamId] };
    const metricRange = { from: new Date("2026-03-07T00:00:00.000Z"), to: new Date("2026-03-10T12:00:00.000Z") };
    const [firstRead, replayedRead] = await Promise.all([
      repository.getMetrics(teamId, actor, undefined, metricRange),
      repository.getMetrics(teamId, actor, undefined, metricRange),
    ]);
    const lastDaily = firstRead.metrics.daily.at(-1);
    if (
      firstRead.metrics.throughput !== 1
      || firstRead.metrics.wip !== 1
      || firstRead.metrics.blockedSeconds !== 7_200
      || firstRead.metrics.activeSeconds !== 75_600
      || firstRead.metrics.daily.reduce((sum, row) => sum + row.deliveries, 0) !== firstRead.metrics.throughput
      || lastDaily?.wip !== firstRead.metrics.wip
      || firstRead.metrics.cumulativeFlow.at(-1)?.totalWip !== firstRead.metrics.wip
      || firstRead.source.datasetVersion !== replayedRead.source.datasetVersion
      || firstRead.source.exclusions.estimatedHistory !== 0
      || firstRead.source.exclusions.cancelledRuns !== 0
    ) throw new Error("Repository metrics, daily series, CFD, exclusions, and dataset version did not reconcile.");

    const alertEventId = await insertEvent({
      key: "alert-rebuild",
      type: "kanban.alert.evaluate",
      aggregateId: workspaceId,
      payload: { scheduledAt: "2026-03-10T12:00:00.000Z" },
    });
    await pollOutboxOnce("worker-alert-projection", {
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    });
    const canonicalNotifications = async () => (await admin.query(
      `select type, title, body, action_url, deduplication_key
       from public.kanban_notifications
       where workspace_id = $1
       order by deduplication_key`,
      [workspaceId],
    )).rows;
    const firstNotifications = await canonicalNotifications();
    if (!firstNotifications.some((row) => row.type === "sle_breached")
      || !firstNotifications.some((row) => row.type === "wip_override_overdue")
      || !firstNotifications.some((row) => row.type === "bottleneck")) {
      throw new Error("The hourly scan did not emit SLE, overdue override, and persistent capacity signals.");
    }
    await admin.query(
      "update public.outbox_events set status = 'pending', attempts = 0, available_at = now(), processed_at = null, leased_until = null, lease_owner = null where id = $1",
      [alertEventId],
    );
    await pollOutboxOnce("worker-alert-replay", {
      batchSize: 1,
      concurrency: 1,
      leaseSeconds: 30,
      maxAttempts: 8,
      prisma,
      logger: quiet,
    });
    const replayedNotifications = await canonicalNotifications();
    if (JSON.stringify(replayedNotifications) !== JSON.stringify(firstNotifications)) {
      throw new Error("Replaying the same alert window changed canonical notifications.");
    }

    console.log("Worker integration test passed: crash recovery, lease fencing, 10-worker contention, retry exhaustion, replay-safe metrics, reconciled flow reads, and windowed notifications.");
  } finally {
    if (prisma) await prisma.$disconnect();
    await admin.query("delete from public.outbox_events where deduplication_key like $1", [`${deduplicationPrefix}%`]).catch(() => undefined);
    await admin.query("delete from public.workspaces where id = $1", [workspaceId]).catch(() => undefined);
    await admin.query("delete from public.users where id = $1", [userId]).catch(() => undefined);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Worker integration test failed.");
  process.exitCode = 1;
});
