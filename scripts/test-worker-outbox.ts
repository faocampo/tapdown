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
const deduplicationPrefix = `worker-integration:${runId}:`;

async function insertEvent(input: {
  key: string;
  type?: string;
  status?: "pending" | "processing";
  attempts?: number;
  leasedUntil?: Date;
  leaseOwner?: string;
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
      values ($1, $2, $3, 'worker_integration', $4, '{}'::jsonb, $5, $6, $7, $8, $9)
      returning id::text
    `,
    [
      eventId,
      workspaceId,
      input.type ?? "search.index",
      input.key,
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

    console.log("Worker integration test passed: crash recovery, lease fencing, 10-worker contention, and retry exhaustion.");
  } finally {
    if (prisma) await prisma.$disconnect();
    await admin.query("delete from public.outbox_events where deduplication_key like $1", [`${deduplicationPrefix}%`]).catch(() => undefined);
    await admin.query("delete from public.workspaces where id = $1", [workspaceId]).catch(() => undefined);
    await admin.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Worker integration test failed.");
  process.exitCode = 1;
});
