import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const adminUrl = process.env.MIGRATION_TEST_DATABASE_URL;
if (!adminUrl) throw new Error("MIGRATION_TEST_DATABASE_URL is required.");
const target = new URL(adminUrl);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.endsWith("_migration_test")) {
  throw new Error("Webhook integration tests require a localhost database whose name ends with _migration_test.");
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
  DATABASE_URL_WEB: runtimeUrl.toString(),
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3100",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "release-gate-publishable-key",
  APP_ENCRYPTION_KEY: "release-gate-encryption-key-000001",
  CURVE_INTEGRATION_REQUESTS_PER_MINUTE: "10000",
});

const admin = new Pool({ connectionString: adminUrl, max: 12 });
const workspaceId = randomUUID();
const otherWorkspaceId = randomUUID();
const actorId = randomUUID();
const otherActorId = randomUUID();
const integrationId = randomUUID();
const otherIntegrationId = randomUUID();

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
    `insert into public.workspaces (id, slug, name, timezone, updated_at)
     values ($1, $2, 'Webhook integration workspace', 'UTC', now()),
            ($3, $4, 'Other webhook workspace', 'UTC', now())`,
    [workspaceId, `webhook-${workspaceId}`, otherWorkspaceId, `webhook-${otherWorkspaceId}`],
  );
  await admin.query(
    `insert into public.users (id, email, display_name, updated_at)
     values ($1, $2, 'Webhook administrator', now()),
            ($3, $4, 'Other administrator', now())`,
    [actorId, `webhook-${actorId}@curve.local`, otherActorId, `webhook-${otherActorId}@curve.local`],
  );
  await admin.query(
    `insert into public.memberships (workspace_id, user_id, role, status)
     values ($1, $2, 'admin', 'active'), ($3, $4, 'admin', 'active')`,
    [workspaceId, actorId, otherWorkspaceId, otherActorId],
  );
  await admin.query(
    `insert into public.integrations (
       id, workspace_id, provider, status, encrypted_credential_ref, owner_id, scopes, config, secret_rotation_due_at
     ) values
       ($1, $2, 'slack', 'active', 'vault:slack/test', $3, '["chat:write"]'::jsonb, '{}'::jsonb, now() + interval '30 days'),
       ($4, $5, 'slack', 'active', 'vault:slack/other', $6, '["chat:write"]'::jsonb, '{}'::jsonb, now() + interval '30 days')`,
    [integrationId, workspaceId, actorId, otherIntegrationId, otherWorkspaceId, otherActorId],
  );
}

async function assertServerOnlyTablesFailClosed() {
  const client = await admin.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: actorId, workspace_id: workspaceId })]);
    let denied = false;
    try {
      await client.query("select id from public.webhook_events");
    } catch (error) {
      denied = error instanceof Error && /permission denied|row-level security/i.test(error.message);
    }
    if (!denied) throw new Error("Authenticated browser access to webhook receipts did not fail closed.");
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

async function main() {
  const { closeDatabase } = await import("../src/lib/db");
  const {
    listIntegrationHealth,
    listWebhookEvents,
    persistWebhookEvent,
    replayWebhookEvent,
  } = await import("../src/modules/integrations/webhook-runtime");
  const { processJob } = await import("../workers/index");
  const actor = { userId: actorId, workspaceId, role: "admin" as const, teamIds: [] };
  const otherActor = { userId: otherActorId, workspaceId: otherWorkspaceId, role: "admin" as const, teamIds: [] };

  try {
    await seed();
    const sharedInput = {
      provider: "slack" as const,
      workspaceId,
      providerEventId: `concurrent-${randomUUID()}`,
      payload: { event_id: "provider-event-1", event: { type: "message", channel: "C1" } },
      normalized: { eventType: "message", channelId: "C1", textHash: "a".repeat(64) },
      requestId: "webhook-contention",
      verificationResult: "verified",
    };
    const contention = await Promise.all(Array.from({ length: 10 }, () => persistWebhookEvent(sharedInput)));
    if (contention.filter((result) => result.status === "accepted").length !== 1 || contention.filter((result) => result.status === "duplicate").length !== 9) {
      throw new Error("Concurrent identical webhook receipts did not resolve to one accepted event and nine duplicates.");
    }
    const webhookEventId = contention.find((result) => result.status === "accepted")?.webhookEventId;
    if (!webhookEventId) throw new Error("The durable webhook receipt was not returned.");
    const [receiptCount, outboxCount] = await Promise.all([
      admin.query<{ count: string }>("select count(*)::text as count from public.webhook_events where integration_id = $1 and provider_event_id = $2", [integrationId, sharedInput.providerEventId]),
      admin.query<{ count: string }>("select count(*)::text as count from public.outbox_events where deduplication_key = $1", [`webhook:${integrationId}:${sharedInput.providerEventId}`]),
    ]);
    if (receiptCount.rows[0]?.count !== "1" || outboxCount.rows[0]?.count !== "1") {
      throw new Error("Webhook receipt and normalized outbox work were not persisted exactly once.");
    }
    await persistWebhookEvent({ ...sharedInput, payload: { event_id: "provider-event-1", changed: true } })
      .then(() => { throw new Error("A provider event replay with a different payload was accepted."); })
      .catch((error) => {
        if (!error || typeof error !== "object" || !("code" in error) || error.code !== "CONFLICT") throw error;
      });

    const atomicEventId = `atomic-${randomUUID()}`;
    await admin.query(
      `insert into public.outbox_events (
         id, workspace_id, event_type, aggregate_type, aggregate_id, payload, deduplication_key
       ) values ($1, $2, 'integration.test.collision', 'test', $3, '{}'::jsonb, $4)`,
      [randomUUID(), workspaceId, atomicEventId, `webhook:${integrationId}:${atomicEventId}`],
    );
    await persistWebhookEvent({ ...sharedInput, providerEventId: atomicEventId, requestId: "webhook-atomicity" })
      .then(() => { throw new Error("A webhook receipt committed without its normalized outbox event."); })
      .catch((error) => {
        if (!(error instanceof Error) || !/unique|duplicate/i.test(error.message)) throw error;
      });
    const rolledBack = await admin.query<{ count: string }>(
      "select count(*)::text as count from public.webhook_events where integration_id = $1 and provider_event_id = $2",
      [integrationId, atomicEventId],
    );
    if (rolledBack.rows[0]?.count !== "0") throw new Error("Webhook receipt atomicity failed after outbox insertion failure.");

    const completed: string[] = [];
    const failed: string[] = [];
    await processJob({
      id: `webhook-job-success-${randomUUID()}`,
      type: "integration.webhook.received",
      attempt: 1,
      workspaceId,
      payload: { webhookEventId, provider: "slack", normalized: sharedInput.normalized, requestId: "worker-success" },
    }, {
      log: () => undefined,
      markCompleted: async (id) => { completed.push(id); },
      markFailed: async (id) => { failed.push(id); },
      maxAttempts: 8,
    });
    if (completed.length !== 1 || failed.length !== 0) throw new Error("A valid webhook was not completed by the worker.");

    const failedReceipt = await persistWebhookEvent({
      ...sharedInput,
      providerEventId: `failed-${randomUUID()}`,
      requestId: "worker-failure",
    });
    const failedWebhookEventId = failedReceipt.status === "persistence_disabled" ? undefined : failedReceipt.webhookEventId;
    if (!failedWebhookEventId) throw new Error("The failure fixture receipt was not created.");
    await processJob({
      id: `webhook-job-failure-${randomUUID()}`,
      type: "integration.webhook.received",
      attempt: 1,
      workspaceId,
      payload: { webhookEventId: failedWebhookEventId, provider: "gitlab", normalized: sharedInput.normalized, requestId: "worker-failure" },
    }, {
      log: () => undefined,
      markCompleted: async () => undefined,
      markFailed: async (id) => { failed.push(id); },
      maxAttempts: 1,
    });
    const failedRow = await admin.query<{ status: string; failure_class: string | null; error_message: string | null }>(
      "select status::text, failure_class, error_message from public.webhook_events where id = $1",
      [failedWebhookEventId],
    );
    if (failedRow.rows[0]?.status !== "dead_letter" || !failedRow.rows[0]?.failure_class || !failedRow.rows[0]?.error_message) {
      throw new Error("An exhausted webhook failure did not become a diagnosable dead letter.");
    }
    if (/token=|password=|postgres(?:ql)?:\/\//i.test(failedRow.rows[0].error_message)) {
      throw new Error("Webhook failure diagnostics retained secret material.");
    }

    const degraded = await listIntegrationHealth(actor);
    if (degraded.length !== 1 || degraded[0]?.health !== "degraded" || degraded[0]?.recentWebhooks.find((event) => event.id === failedWebhookEventId)?.replayAvailable !== true) {
      throw new Error("Integration health did not surface the terminal webhook failure and replay action.");
    }
    const replay = await replayWebhookEvent(actor, integrationId, failedWebhookEventId, "webhook-replay", `webhook-replay-${randomUUID()}`);
    if (replay.status !== "queued") throw new Error("A manager webhook replay was not queued.");
    const replayedRow = await admin.query<{ status: string; failure_class: string | null; error_message: string | null }>(
      "select status::text, failure_class, error_message from public.webhook_events where id = $1",
      [failedWebhookEventId],
    );
    if (replayedRow.rows[0]?.status !== "pending" || replayedRow.rows[0]?.failure_class || replayedRow.rows[0]?.error_message) {
      throw new Error("Webhook replay did not reset the operational receipt state.");
    }

    const [visible, otherVisible] = await Promise.all([listIntegrationHealth(actor), listIntegrationHealth(otherActor)]);
    if (visible.length !== 1 || visible[0]?.id !== integrationId || otherVisible.length !== 1 || otherVisible[0]?.id !== otherIntegrationId) {
      throw new Error("Integration health crossed a workspace boundary.");
    }
    await listWebhookEvents(otherActor, integrationId)
      .then(() => { throw new Error("A cross-workspace webhook event list was returned."); })
      .catch((error) => {
        if (!error || typeof error !== "object" || !("code" in error) || error.code !== "NOT_FOUND") throw error;
      });
    await assertServerOnlyTablesFailClosed();
    console.log("Webhook integration gate passed: atomic receipt, contention deduplication, conflict detection, worker health, replay, and workspace isolation.");
  } finally {
    await admin.query("delete from public.workspaces where id = any($1::uuid[])", [[workspaceId, otherWorkspaceId]]).catch(() => undefined);
    await closeDatabase().catch(() => undefined);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Webhook integration gate failed.");
  process.exitCode = 1;
});
