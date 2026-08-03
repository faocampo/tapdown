import { performance } from "node:perf_hooks";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("MIGRATION_TEST_DATABASE_URL is required.");
const target = new URL(adminUrl);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_migration_test")) {
  throw new Error("Performance gates require a localhost database whose name ends with _migration_test.");
}

const runtimeRole = "curve_release_test";
const runtimePassword = `curve-release-${randomUUID()}`;
const runtimeUrl = new URL(adminUrl);
runtimeUrl.username = runtimeRole;
runtimeUrl.password = runtimePassword;

Object.assign(process.env, {
  NODE_ENV: "test",
  CURVE_RUNTIME_ROLE: "web",
  CURVE_DEMO_MODE: "false",
  KANBAN_PERSISTENCE_MODE: "postgres",
  KANBAN_FLOW_ENABLED: "true",
  KANBAN_WIP_ENFORCEMENT_ENABLED: "true",
  DATABASE_URL_WEB: runtimeUrl.toString(),
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "release-gate-publishable-key",
  APP_ENCRYPTION_KEY: "release-gate-encryption-key-000001",
  DB_POOL_MAX: "20",
  DB_SLOW_QUERY_MS: "60000",
});

const admin = new Pool({ connectionString: adminUrl, max: 4 });
const workspaceId = randomUUID();
const actorId = randomUUID();
const workflowId = randomUUID();
const teamId = randomUUID();
const queueStateId = randomUUID();
const activeStateId = randomUUID();
const doneStateId = randomUUID();
const policyId = randomUUID();
const limitId = randomUUID();
const sleId = randomUUID();
const statePolicyIds = [randomUUID(), randomUUID(), randomUUID()];
const issueCount = 10_000;

type GateResult = { name: string; p95Ms: number; maximumMs: number; budgetMs: number; samples: number };

function percentile95(values: number[]) {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.max(0, Math.ceil(ordered.length * 0.95) - 1)] ?? 0;
}

async function measure(name: string, budgetMs: number, samples: number, operation: (index: number) => Promise<unknown>): Promise<GateResult> {
  await operation(-1);
  const durations: number[] = [];
  for (let index = 0; index < samples; index += 1) {
    const started = performance.now();
    await operation(index);
    durations.push(performance.now() - started);
  }
  const result = {
    name,
    p95Ms: Math.round(percentile95(durations) * 100) / 100,
    maximumMs: Math.round(Math.max(...durations) * 100) / 100,
    budgetMs,
    samples,
  };
  if (result.p95Ms > budgetMs) throw new Error(`${name} p95 ${result.p95Ms} ms exceeded the ${budgetMs} ms release budget.`);
  return result;
}

async function seed() {
  await admin.query(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = '${runtimeRole}') then
        create role ${runtimeRole} login superuser password '${runtimePassword}';
      else
        alter role ${runtimeRole} password '${runtimePassword}';
      end if;
    end
    $$;
  `);
  await admin.query(
    "insert into public.workspaces (id, slug, name, timezone, updated_at) values ($1, $2, 'Performance gate workspace', 'UTC', now())",
    [workspaceId, `performance-${workspaceId}`],
  );
  await admin.query(
    "insert into public.users (id, email, display_name, updated_at) values ($1, $2, 'Performance administrator', now())",
    [actorId, `performance-${actorId}@curve.local`],
  );
  await admin.query("insert into public.memberships (workspace_id, user_id, role, status) values ($1, $2, 'admin', 'active')", [workspaceId, actorId]);
  await admin.query("insert into public.workflows (id, workspace_id, name) values ($1, $2, 'Performance workflow')", [workflowId, workspaceId]);
  await admin.query(
    `insert into public.workflow_states (id, workflow_id, name, position, category, color) values
       ($1, $4, 'Ready', 1, 'unstarted', '#64748b'),
       ($2, $4, 'Active', 2, 'started', '#2563eb'),
       ($3, $4, 'Done', 3, 'completed', '#16a34a')`,
    [queueStateId, activeStateId, doneStateId, workflowId],
  );
  await admin.query(
    `insert into public.workflow_transitions (workflow_id, from_state_id, to_state_id)
     values ($1, $2, $3), ($1, $3, $4)`,
    [workflowId, queueStateId, activeStateId, doneStateId],
  );
  await admin.query(
    "insert into public.teams (id, workspace_id, workflow_id, key, name, color) values ($1, $2, $3, $4, 'Performance team', '#2563eb')",
    [teamId, workspaceId, workflowId, `performance-${teamId}`],
  );
  await admin.query("insert into public.team_memberships (team_id, user_id, role) values ($1, $2, 'admin')", [teamId, actorId]);
  await admin.query(
    `insert into public.kanban_policies (
       id, workspace_id, workflow_id, version, status, commitment_state_id, delivery_state_id,
       working_agreement, created_by, published_by, published_at, effective_at, updated_at
     ) values ($1, $2, $3, 1, 'observing', $4, $5, 'Pull only when capacity is available.', $6, $6, now(), now(), now())`,
    [policyId, workspaceId, workflowId, activeStateId, doneStateId, actorId],
  );
  await admin.query(
    `insert into public.kanban_state_policies (
       id, workspace_id, policy_id, state_id, flow_kind, entry_policy, exit_policy, pull_policy, blocking_policy, completion_policy
     ) values
       ($1, $4, $5, $6, 'queue', 'Ready', 'Capacity', 'Ranked', 'Escalate', 'Pulled'),
       ($2, $4, $5, $7, 'active', 'Capacity', 'Validated', 'Oldest first', 'Escalate', 'Done'),
       ($3, $4, $5, $8, 'finished', 'Delivered', 'None', 'None', 'None', 'Delivered')`,
    [...statePolicyIds, workspaceId, policyId, queueStateId, activeStateId, doneStateId],
  );
  await admin.query(
    "insert into public.kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, allow_override) values ($1, $2, $3, 'Workflow capacity', 10000, 'workflow', true)",
    [limitId, workspaceId, policyId],
  );
  await admin.query(
    "insert into public.kanban_wip_limit_states (workspace_id, limit_id, state_id) values ($1, $2, $3), ($1, $2, $4)",
    [workspaceId, limitId, activeStateId, doneStateId],
  );
  await admin.query(
    "insert into public.kanban_sles (id, workspace_id, policy_id, target_probability, target_seconds) values ($1, $2, $3, 85, 691200)",
    [sleId, workspaceId, policyId],
  );
  await admin.query(
    `insert into public.issues (
       id, workspace_id, team_id, state_id, creator_id, number, identifier, title, search_text,
       priority, class_of_service, current_state_entered_at, committed_at, delivered_at, version, created_at, updated_at
     )
     select gen_random_uuid(), $1, $2,
       case when item <= 3000 then $3::uuid when item <= 8000 then $4::uuid else $5::uuid end,
       $6, item, 'PERF-' || item, 'Performance issue ' || item, 'Performance issue ' || item,
       'medium', 'standard',
       now() - ((item % 365) || ' days')::interval,
       case when item > 3000 then now() - (((item % 90) + 10) || ' days')::interval else null end,
       case when item > 8000 then now() - ((item % 90) || ' days')::interval else null end,
       1,
       now() - (((item % 365) + 30) || ' days')::interval,
       now() - ((item % 30) || ' days')::interval
     from generate_series(1, $7::integer) item`,
    [workspaceId, teamId, queueStateId, activeStateId, doneStateId, actorId, issueCount],
  );
  await admin.query(
    `insert into public.issue_flow_runs (
       id, workspace_id, issue_id, team_id, workflow_id, policy_id, sequence, committed_at,
       delivered_at, cycle_time_seconds, blocked_time_seconds, class_of_service, data_quality, created_at
     )
     select gen_random_uuid(), i.workspace_id, i.id, i.team_id, $1, $2, 1, i.committed_at,
       i.delivered_at,
       case when i.delivered_at is not null then extract(epoch from (i.delivered_at - i.committed_at))::integer else null end,
       0, i.class_of_service, 'exact', i.committed_at
     from public.issues i
     where i.workspace_id = $3 and i.committed_at is not null`,
    [workflowId, policyId, workspaceId],
  );
  await admin.query(
    `update public.issues i
     set active_flow_run_id = run.id
     from public.issue_flow_runs run
     where run.issue_id = i.id and i.workspace_id = $1 and i.delivered_at is null and i.committed_at is not null`,
    [workspaceId],
  );
  await admin.query(
    `insert into public.issue_state_transitions (
       id, workspace_id, issue_id, flow_run_id, from_state_id, to_state_id, actor_id,
       occurred_at, expected_version, request_id, data_quality
     )
     select gen_random_uuid(), run.workspace_id, run.issue_id, run.id, $1, $2, $3,
       run.committed_at, 1, 'performance-commit-' || issue.number, 'exact'
     from public.issue_flow_runs run
     join public.issues issue on issue.id = run.issue_id
     where run.workspace_id = $4`,
    [queueStateId, activeStateId, actorId, workspaceId],
  );
  await admin.query(
    `insert into public.issue_state_transitions (
       id, workspace_id, issue_id, flow_run_id, from_state_id, to_state_id, actor_id,
       occurred_at, expected_version, request_id, data_quality
     )
     select gen_random_uuid(), run.workspace_id, run.issue_id, run.id, $1, $2, $3,
       run.delivered_at, 2, 'performance-delivery-' || issue.number, 'exact'
     from public.issue_flow_runs run
     join public.issues issue on issue.id = run.issue_id
     where run.workspace_id = $4 and run.delivered_at is not null`,
    [activeStateId, doneStateId, actorId, workspaceId],
  );
  await admin.query(
    `insert into public.kanban_metric_daily (
       id, workspace_id, team_id, workflow_id, reporting_date, state_id, class_of_service,
       end_of_day_wip, arrivals, commitments, deliveries, cancellations, blocked_items,
       accumulated_blocked_seconds, data_quality, last_observed_at
     )
     select gen_random_uuid(), $1, $2, $3, day::date, $4, 'standard',
       5000, 28, 25, 22, 0, 0, 0, 'exact', day
     from generate_series((current_date - interval '364 days')::date, current_date, interval '1 day') day`,
    [workspaceId, teamId, workflowId, activeStateId],
  );
  await admin.query("analyze public.issues");
  await admin.query("analyze public.issue_flow_runs");
  await admin.query("analyze public.issue_state_transitions");
  await admin.query("analyze public.kanban_metric_daily");
}

async function main() {
  const { closeDatabase } = await import("../src/lib/db");
  const { PostgresKanbanRepository } = await import("../src/modules/kanban/infrastructure/postgres-repository");
  const repository = new PostgresKanbanRepository();
  const actor = { userId: actorId, workspaceId, role: "admin" as const, teamIds: [teamId], teamRoles: { [teamId]: "admin" as const } };
  try {
    await seed();
    const total = await admin.query<{ count: string }>("select count(*)::text as count from public.issues where workspace_id = $1", [workspaceId]);
    if (Number(total.rows[0]?.count) < issueCount) throw new Error(`Performance fixture contains only ${total.rows[0]?.count ?? 0} issues.`);
    const results: GateResult[] = [];
    results.push(await measure("board", 800, 10, () => repository.getBoard(teamId, actor)));

    const candidates = await admin.query<{ id: string }>(
      "select id::text from public.issues where workspace_id = $1 and state_id = $2 order by number asc limit 21",
      [workspaceId, queueStateId],
    );
    results.push(await measure("transition", 700, 20, async (index) => {
      const candidate = candidates.rows[index + 1];
      if (!candidate) throw new Error("The performance transition fixture is incomplete.");
      await repository.transition(
        { issueId: candidate.id, toStateId: activeStateId, expectedVersion: 1, reason: "Performance release gate." },
        actor,
        `performance-transition-${index}-${randomUUID()}`,
      );
    }));

    const now = new Date();
    results.push(await measure("current metrics", 1_500, 6, () => repository.getMetrics(
      teamId,
      actor,
      undefined,
      { from: new Date(now.getTime() - 30 * 86_400_000), to: now },
    )));
    results.push(await measure("one-year chart", 2_000, 6, () => repository.getMetrics(
      teamId,
      actor,
      undefined,
      { from: new Date(now.getTime() - 365 * 86_400_000), to: now },
    )));

    const forecastInput = {
      teamId,
      workflowId,
      classOfService: "standard" as const,
      mode: "date_for_items" as const,
      itemCount: 20,
      historyDays: 90,
      simulations: 10_000,
      seed: 20260723,
    };
    await repository.forecast(forecastInput, actor);
    results.push(await measure("cached forecast", 250, 10, () => repository.forecast(forecastInput, actor)));

    console.log(JSON.stringify({ event: "performance_release_gate", issueCount: Number(total.rows[0]?.count), results }, null, 2));
  } finally {
    await admin.query("delete from public.workspaces where id = $1", [workspaceId]).catch(() => undefined);
    await closeDatabase().catch(() => undefined);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Performance release gate failed.");
  process.exitCode = 1;
});
