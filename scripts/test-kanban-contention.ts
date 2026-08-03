import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("MIGRATION_TEST_DATABASE_URL is required.");
const target = new URL(adminUrl);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_migration_test")) {
  throw new Error("Kanban contention tests require a localhost database whose name ends with _migration_test.");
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
const candidateCount = 10;
const candidateIds = Array.from({ length: candidateCount }, () => randomUUID());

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
    "insert into public.workspaces (id, slug, name, timezone, updated_at) values ($1, $2, 'Contention workspace', 'UTC', now())",
    [workspaceId, `contention-${workspaceId}`],
  );
  await admin.query(
    "insert into public.users (id, email, display_name, updated_at) values ($1, $2, 'Contention administrator', now())",
    [actorId, `contention-${actorId}@curve.local`],
  );
  await admin.query("insert into public.memberships (workspace_id, user_id, role, status) values ($1, $2, 'admin', 'active')", [workspaceId, actorId]);
  await admin.query("insert into public.workflows (id, workspace_id, name) values ($1, $2, 'Contention workflow')", [workflowId, workspaceId]);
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
    "insert into public.teams (id, workspace_id, workflow_id, key, name, color) values ($1, $2, $3, $4, 'Contention team', '#2563eb')",
    [teamId, workspaceId, workflowId, `contention-${teamId}`],
  );
  await admin.query("insert into public.team_memberships (team_id, user_id, role) values ($1, $2, 'admin')", [teamId, actorId]);
  await admin.query(
    `insert into public.kanban_policies (
       id, workspace_id, workflow_id, version, status, commitment_state_id, delivery_state_id,
       working_agreement, created_by, published_by, published_at, effective_at, updated_at
     ) values ($1, $2, $3, 1, 'enforced', $4, $5, 'Pull only when capacity is available.', $6, $6, now(), now(), now())`,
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
    "insert into public.kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, allow_override) values ($1, $2, $3, 'Active slot', 1, 'state', false)",
    [limitId, workspaceId, policyId],
  );
  await admin.query(
    "insert into public.kanban_wip_limit_states (workspace_id, limit_id, state_id) values ($1, $2, $3)",
    [workspaceId, limitId, activeStateId],
  );
  await admin.query(
    "insert into public.kanban_sles (id, workspace_id, policy_id, target_probability, target_seconds) values ($1, $2, $3, 85, 691200)",
    [sleId, workspaceId, policyId],
  );
  await admin.query(
    `insert into public.issues (
       id, workspace_id, team_id, state_id, creator_id, number, identifier, title, search_text,
       priority, class_of_service, current_state_entered_at, version, created_at, updated_at
     )
     select id, $1, $2, $3, $4, row_number() over (), 'CONT-' || row_number() over (), 'Contention candidate', 'Contention candidate',
       'medium', 'standard', now(), 1, now(), now()
     from unnest($5::uuid[]) as id`,
    [workspaceId, teamId, queueStateId, actorId, candidateIds],
  );
}

async function main() {
  const { closeDatabase } = await import("../src/lib/db");
  const { PostgresKanbanRepository } = await import("../src/modules/kanban/infrastructure/postgres-repository");
  const actor = { userId: actorId, workspaceId, role: "admin" as const, teamIds: [teamId] };
  const repository = new PostgresKanbanRepository();

  try {
    await seed();
    const requestIds = candidateIds.map((_, index) => `contention-${workspaceId}-${index}`);
    const results = await Promise.allSettled(candidateIds.map((issueId, index) =>
      repository.transition({ issueId, toStateId: activeStateId, expectedVersion: 1 }, actor, requestIds[index]!)));

    const succeeded = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    if (succeeded.length !== 1 || rejected.length !== candidateCount - 1) {
      throw new Error(`Expected exactly one accepted transition, got ${succeeded.length} accepted and ${rejected.length} rejected.`);
    }
    for (const result of rejected) {
      const code = result.status === "rejected" && result.reason && typeof result.reason === "object" && "code" in result.reason ? result.reason.code : undefined;
      if (code !== "WIP_LIMIT_EXCEEDED") throw new Error(`A losing transition rejected with ${String(code)} instead of WIP_LIMIT_EXCEEDED.`);
    }
    const winnerIndex = results.findIndex((result) => result.status === "fulfilled");
    const winnerRequestId = requestIds[winnerIndex]!;
    const winnerIssueId = candidateIds[winnerIndex]!;

    const [ledger, outbox, flowRuns, wip] = await Promise.all([
      admin.query<{ count: string }>("select count(*)::text as count from public.issue_state_transitions where workspace_id = $1 and request_id like $2", [workspaceId, `contention-${workspaceId}-%`]),
      admin.query<{ count: string }>("select count(*)::text as count from public.outbox_events where workspace_id = $1 and deduplication_key like $2", [workspaceId, `transition:contention-${workspaceId}-%`]),
      admin.query<{ count: string }>("select count(*)::text as count from public.issue_flow_runs where workspace_id = $1 and delivered_at is null and cancelled_at is null", [workspaceId]),
      admin.query<{ count: string }>("select count(*)::text as count from public.issues where workspace_id = $1 and state_id = $2", [workspaceId, activeStateId]),
    ]);
    if (ledger.rows[0]?.count !== "1" || outbox.rows[0]?.count !== "1" || flowRuns.rows[0]?.count !== "1" || wip.rows[0]?.count !== "1") {
      throw new Error(`Contention evidence mismatch: ledger=${ledger.rows[0]?.count} outbox=${outbox.rows[0]?.count} flowRuns=${flowRuns.rows[0]?.count} wip=${wip.rows[0]?.count}.`);
    }

    const replay = await repository.transition({ issueId: winnerIssueId, toStateId: activeStateId, expectedVersion: 1 }, actor, winnerRequestId);
    if (!("idempotentReplay" in replay) || replay.idempotentReplay !== true) {
      throw new Error("Retrying the winning request did not return the original recorded result.");
    }
    const [ledgerAfter, outboxAfter] = await Promise.all([
      admin.query<{ count: string }>("select count(*)::text as count from public.issue_state_transitions where workspace_id = $1 and request_id like $2", [workspaceId, `contention-${workspaceId}-%`]),
      admin.query<{ count: string }>("select count(*)::text as count from public.outbox_events where workspace_id = $1 and deduplication_key like $2", [workspaceId, `transition:contention-${workspaceId}-%`]),
    ]);
    if (ledgerAfter.rows[0]?.count !== "1" || outboxAfter.rows[0]?.count !== "1") {
      throw new Error("The idempotent retry recorded duplicate transition evidence.");
    }

    console.log("Kanban contention test passed: ten competing transitions, exactly one accepted entry, replay returned the original result.");
  } finally {
    await closeDatabase().catch(() => undefined);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
