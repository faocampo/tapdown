import { randomBytes, randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { databaseUrlForRole, getMigrationRuntimeEnvironment } from "../src/lib/env";

config({ path: ".env.local" });

const databaseUrl = databaseUrlForRole(getMigrationRuntimeEnvironment({ ...process.env, CURVE_RUNTIME_ROLE: "migration" }))!;
const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL ?? "admin@curve.local";
const generatedPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD ? undefined : randomBytes(32).toString("base64url");
const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? generatedPassword;

if (!adminPassword || adminPassword.length < 20) throw new Error("BOOTSTRAP_ADMIN_PASSWORD must be at least 20 characters.");

const ids = {
  workspace: "00000000-0000-4000-8000-000000000001",
  workflow: "00000000-0000-4000-8000-000000000002",
  policy: "00000000-0000-4000-8000-000000000003",
  workflowLimit: "00000000-0000-4000-8000-000000000004",
  activeLimit: "00000000-0000-4000-8000-000000000005",
  expediteLimit: "00000000-0000-4000-8000-000000000006",
  teams: [
    "00000000-0000-4000-8000-000000000101",
    "00000000-0000-4000-8000-000000000102",
    "00000000-0000-4000-8000-000000000103",
    "00000000-0000-4000-8000-000000000104",
    "00000000-0000-4000-8000-000000000105",
    "00000000-0000-4000-8000-000000000106",
  ],
  states: [
    "00000000-0000-4000-8000-000000000201",
    "00000000-0000-4000-8000-000000000202",
    "00000000-0000-4000-8000-000000000203",
    "00000000-0000-4000-8000-000000000204",
    "00000000-0000-4000-8000-000000000205",
    "00000000-0000-4000-8000-000000000206",
    "00000000-0000-4000-8000-000000000207",
    "00000000-0000-4000-8000-000000000208",
    "00000000-0000-4000-8000-000000000209",
  ],
};

const teams = [
  ["WEB", "Web", "#6366f1"],
  ["API", "Backend", "#0ea5e9"],
  ["IOS", "iOS", "#8b5cf6"],
  ["AND", "Android", "#22c55e"],
  ["DATA", "Data Engineering", "#f59e0b"],
  ["AI", "AI Engineering", "#ec4899"],
] as const;

const states = [
  ["Backlog", "backlog", "#8a8f98"],
  ["Ready to go", "unstarted", "#a78bfa"],
  ["Scoping", "started", "#60a5fa"],
  ["Solution design", "started", "#c084fc"],
  ["Development", "started", "#6366f1"],
  ["Staging", "started", "#f59e0b"],
  ["Shipped & Monitoring", "started", "#14b8a6"],
  ["Done", "completed", "#22c55e"],
  ["Blocked", "started", "#ef4444"],
] as const;

type SampleIssue = {
  identifier: string;
  number: number;
  teamIndex: number;
  stateIndex: number;
  title: string;
  committedDays?: number;
  blockedFromStateIndex?: number;
  classOfService: "standard" | "fixed_date" | "expedite" | "intangible";
  dueDate?: string;
};

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

async function upsertAdmin(client: PoolClient) {
  const existing = await client.query<{ id: string }>("SELECT id FROM auth.users WHERE email = $1", [adminEmail]);
  const adminId = existing.rows[0]?.id ?? randomUUID();
  const appMetadata = {
    provider: "email",
    providers: ["email"],
    workspace_id: ids.workspace,
    workspace_role: "admin",
    team_ids: ids.teams,
  };

  await client.query(
    `INSERT INTO auth.users (
       instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
       confirmation_token, recovery_token, email_change_token_new, email_change,
       phone, phone_change, phone_change_token, email_change_token_current, reauthentication_token,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at
     ) VALUES (
       '00000000-0000-0000-0000-000000000000', $1::uuid, 'authenticated', 'authenticated', $2,
       crypt($3, gen_salt('bf', 12)), now(), '', '', '', '', '', '', '', '', '', $4::jsonb,
       jsonb_build_object('display_name', 'Curve Administrator'), now(), now()
     )
     ON CONFLICT (id) DO UPDATE SET
       email = EXCLUDED.email,
       encrypted_password = EXCLUDED.encrypted_password,
       email_confirmed_at = now(),
       confirmation_token = '',
       recovery_token = '',
       email_change_token_new = '',
       email_change = '',
       phone = '',
       phone_change = '',
       phone_change_token = '',
       email_change_token_current = '',
       reauthentication_token = '',
       raw_app_meta_data = EXCLUDED.raw_app_meta_data,
       raw_user_meta_data = EXCLUDED.raw_user_meta_data,
       updated_at = now()`,
    [adminId, adminEmail, adminPassword, JSON.stringify(appMetadata)],
  );
  await client.query(
    `INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at, last_sign_in_at)
     VALUES ($1::text, $2::uuid, jsonb_build_object('sub', $1::text, 'email', $3::text, 'email_verified', true), 'email', now(), now(), now())
     ON CONFLICT (provider, provider_id) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       identity_data = EXCLUDED.identity_data,
       updated_at = now()`,
    [adminId, adminId, adminEmail],
  );
  await client.query(
    `INSERT INTO public.users (id, email, display_name, created_at, updated_at)
     VALUES ($1::uuid, $2, 'Curve Administrator', now(), now())
     ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name, updated_at = now()`,
    [adminId, adminEmail],
  );
  return adminId;
}

async function bootstrap() {
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingWorkspace = await client.query<{ id: string }>("SELECT id FROM public.workspaces WHERE slug = 'curve'");
    if (existingWorkspace.rowCount && existingWorkspace.rows[0].id !== ids.workspace) {
      throw new Error("A different Curve workspace already exists; refusing to overwrite it.");
    }

    const adminId = await upsertAdmin(client);
    await client.query(
      `INSERT INTO public.workspaces (id, slug, name, timezone, created_at, updated_at)
       VALUES ($1::uuid, 'curve', 'Curve', 'America/Argentina/Buenos_Aires', now(), now())
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, timezone = EXCLUDED.timezone, updated_at = now()`,
      [ids.workspace],
    );
    await client.query(
      `INSERT INTO public.memberships (workspace_id, user_id, role, status, created_at)
       VALUES ($1::uuid, $2::uuid, 'admin', 'active', now())
       ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = 'admin', status = 'active'`,
      [ids.workspace, adminId],
    );
    await client.query(
      `INSERT INTO public.workflows (id, workspace_id, name, description)
       VALUES ($1::uuid, $2::uuid, 'Product Development', 'Default delivery workflow for all Curve teams.')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description`,
      [ids.workflow, ids.workspace],
    );

    for (const [index, state] of states.entries()) {
      await client.query(
        `INSERT INTO public.workflow_states (id, workflow_id, name, position, category, color)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5::"StateCategory", $6)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, position = EXCLUDED.position, category = EXCLUDED.category, color = EXCLUDED.color`,
        [ids.states[index], ids.workflow, state[0], index, state[1], state[2]],
      );
    }

    const transitions = new Set<string>();
    const addTransition = (from: number, to: number) => transitions.add(`${from}:${to}`);
    for (let index = 0; index < 7; index += 1) addTransition(index, index + 1);
    for (let index = 0; index < 8; index += 1) if (index !== 8) addTransition(index, 8);
    for (let index = 0; index < 7; index += 1) addTransition(8, index);
    addTransition(7, 6);
    for (const edge of transitions) {
      const [from, to] = edge.split(":").map(Number);
      await client.query(
        `INSERT INTO public.workflow_transitions (workflow_id, from_state_id, to_state_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid)
         ON CONFLICT DO NOTHING`,
        [ids.workflow, ids.states[from], ids.states[to]],
      );
    }

    for (const [index, team] of teams.entries()) {
      await client.query(
        `INSERT INTO public.teams (id, workspace_id, workflow_id, key, name, color, is_archived)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, false)
         ON CONFLICT (id) DO UPDATE SET workflow_id = EXCLUDED.workflow_id, key = EXCLUDED.key, name = EXCLUDED.name, color = EXCLUDED.color, is_archived = false`,
        [ids.teams[index], ids.workspace, ids.workflow, team[0], team[1], team[2]],
      );
      await client.query(
        `INSERT INTO public.team_memberships (team_id, user_id, role)
         VALUES ($1::uuid, $2::uuid, 'admin')
         ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'admin'`,
        [ids.teams[index], adminId],
      );
    }

    await client.query(
      `INSERT INTO public.kanban_policies (
         id, workspace_id, workflow_id, version, status, unit_of_value_name,
         unit_of_value_description, commitment_state_id, delivery_state_id,
         working_agreement, created_by, published_by, created_at, updated_at, published_at, effective_at
       ) VALUES (
         $1::uuid, $2::uuid, $3::uuid, 1, 'observing', 'Issue',
         'An independently deliverable work item.', $4::uuid, $5::uuid,
         'Pull work only when capacity exists. Keep blockers visible and resolve them promptly.',
         $6::uuid, $6::uuid, now(), now(), now(), now()
       ) ON CONFLICT (id) DO UPDATE SET status = 'observing', updated_at = now(), effective_at = now()`,
      [ids.policy, ids.workspace, ids.workflow, ids.states[2], ids.states[7], adminId],
    );
    for (const [index] of states.entries()) {
      const flowKind = index < 2 ? "queue" : index === 7 ? "finished" : "active";
      await client.query(
        `INSERT INTO public.kanban_state_policies (
           id, workspace_id, policy_id, state_id, flow_kind, entry_policy, exit_policy, pull_policy, blocking_policy, completion_policy
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"KanbanFlowKind",
           'Meet the visible entry criteria.', 'Meet the visible exit criteria.', 'Pull only when WIP capacity exists.',
           'Record the blocker and retain WIP responsibility.', 'Confirm the definition of done.'
         ) ON CONFLICT (policy_id, state_id) DO UPDATE SET flow_kind = EXCLUDED.flow_kind`,
        [randomUUID(), ids.workspace, ids.policy, ids.states[index], flowKind],
      );
    }
    const limits = [
      [ids.workflowLimit, 'Workflow WIP', 12, 'workflow', []],
      [ids.activeLimit, 'Active delivery WIP', 6, 'state_group', ids.states.slice(2, 7)],
      [ids.expediteLimit, 'Expedite WIP', 1, 'class_of_service', []],
    ] as const;
    for (const limit of limits) {
      await client.query(
        `INSERT INTO public.kanban_wip_limits (id, workspace_id, policy_id, name, max_items, scope, class_of_service, allow_override)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::"KanbanLimitScope", $7::"ClassOfService", true)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, max_items = EXCLUDED.max_items, scope = EXCLUDED.scope, class_of_service = EXCLUDED.class_of_service`,
        [limit[0], ids.workspace, ids.policy, limit[1], limit[2], limit[3], limit[3] === 'class_of_service' ? 'expedite' : null],
      );
      for (const stateId of limit[4]) {
        await client.query(
          `INSERT INTO public.kanban_wip_limit_states (workspace_id, limit_id, state_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid) ON CONFLICT DO NOTHING`,
          [ids.workspace, limit[0], stateId],
        );
      }
    }
    await client.query(
      `INSERT INTO public.kanban_sles (id, workspace_id, policy_id, target_probability, target_seconds)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 85, 691200)
       ON CONFLICT (policy_id, class_of_service) DO UPDATE SET target_probability = EXCLUDED.target_probability, target_seconds = EXCLUDED.target_seconds`,
      [randomUUID(), ids.workspace, ids.policy],
    );
    const classes = [
      ['standard', 'Standard', '#6366f1', false, false],
      ['fixed_date', 'Fixed Date', '#f59e0b', false, true],
      ['expedite', 'Expedite', '#ef4444', true, false],
      ['intangible', 'Intangible', '#14b8a6', false, false],
    ] as const;
    for (const service of classes) {
      await client.query(
        `INSERT INTO public.kanban_class_policies (id, workspace_id, policy_id, key, name, description, color, is_enabled, manager_only, requires_due_date)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::"ClassOfService", $5, $5, $6, true, $7, $8)
         ON CONFLICT (policy_id, key) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color, manager_only = EXCLUDED.manager_only, requires_due_date = EXCLUDED.requires_due_date`,
        [randomUUID(), ids.workspace, ids.policy, service[0], service[1], service[2], service[3], service[4]],
      );
    }

    const sampleIssues: SampleIssue[] = [
      { identifier: "WEB-1", number: 1, teamIndex: 0, stateIndex: 4, title: "Build the workspace navigation", committedDays: 5, classOfService: "standard" },
      { identifier: "API-1", number: 1, teamIndex: 1, stateIndex: 5, title: "Complete search ranking", committedDays: 4, classOfService: "standard" },
      { identifier: "IOS-1", number: 1, teamIndex: 2, stateIndex: 1, title: "Define mobile deep links", classOfService: "standard" },
      { identifier: "AND-1", number: 1, teamIndex: 3, stateIndex: 0, title: "Align Android workflow states", classOfService: "intangible" },
      { identifier: "DATA-1", number: 1, teamIndex: 4, stateIndex: 8, title: "Make event delivery idempotent", committedDays: 6, blockedFromStateIndex: 4, classOfService: "standard" },
      { identifier: "AI-1", number: 1, teamIndex: 5, stateIndex: 3, title: "Show sources in workspace answers", committedDays: 3, dueDate: "2026-08-06", classOfService: "fixed_date" },
      { identifier: "WEB-2", number: 2, teamIndex: 0, stateIndex: 7, title: "Ship project health indicators", committedDays: 12, classOfService: "standard" },
    ];
    for (const [index, issue] of sampleIssues.entries()) {
      const issueId = `00000000-0000-4000-8000-${String(401 + index).padStart(12, "0")}`;
      const hasFlowRun = issue.committedDays !== undefined;
      const deliveredAt = issue.stateIndex === 7 ? daysAgo(1) : null;
      const flowRunId = hasFlowRun ? `00000000-0000-4000-8000-${String(501 + index).padStart(12, "0")}` : null;
      const activeFlowRunId = deliveredAt ? null : flowRunId;
      const committedAt = issue.committedDays === undefined ? null : daysAgo(issue.committedDays);
      await client.query(
        `INSERT INTO public.issues (
           id, workspace_id, team_id, state_id, creator_id, number, identifier, title, description,
           priority, due_date, class_of_service, current_state_entered_at, active_flow_run_id,
           blocked_from_state_id, committed_at, delivered_at, version, created_at, updated_at
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6, $7::text, $8::text, jsonb_build_object('text', $8::text),
           'medium', $9::date, $10::"ClassOfService", $11, $12::uuid, $13::uuid, $14, $15, 1, $16, now()
         ) ON CONFLICT (workspace_id, identifier) DO UPDATE SET
           state_id = EXCLUDED.state_id, title = EXCLUDED.title, current_state_entered_at = EXCLUDED.current_state_entered_at,
           active_flow_run_id = EXCLUDED.active_flow_run_id, blocked_from_state_id = EXCLUDED.blocked_from_state_id,
           committed_at = EXCLUDED.committed_at, delivered_at = EXCLUDED.delivered_at, updated_at = now()`,
        [issueId, ids.workspace, ids.teams[issue.teamIndex], ids.states[issue.stateIndex], adminId, issue.number, issue.identifier, issue.title, issue.dueDate ?? null, issue.classOfService, committedAt, activeFlowRunId, issue.blockedFromStateIndex === undefined ? null : ids.states[issue.blockedFromStateIndex], committedAt, deliveredAt, daysAgo(issue.committedDays ?? 2)],
      );
      if (flowRunId && committedAt) {
        await client.query(
          `INSERT INTO public.issue_flow_runs (
             id, workspace_id, issue_id, team_id, workflow_id, policy_id, sequence, committed_at, delivered_at,
             is_rework, cycle_time_seconds, blocked_time_seconds, class_of_service, data_quality, created_at
           ) VALUES (
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid, 1, $7, $8,
             false, $9, 0, $10::"ClassOfService", 'exact', $7
           ) ON CONFLICT (issue_id, sequence) DO UPDATE SET delivered_at = EXCLUDED.delivered_at, cycle_time_seconds = EXCLUDED.cycle_time_seconds`,
          [flowRunId, ids.workspace, issueId, ids.teams[issue.teamIndex], ids.workflow, ids.policy, committedAt, deliveredAt, deliveredAt ? Math.floor((deliveredAt.getTime() - committedAt.getTime()) / 1000) : null, issue.classOfService],
        );
      }
    }
    await client.query(
      `INSERT INTO public.issue_blocks (id, workspace_id, issue_id, category, reason, started_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'external_dependency', 'Awaiting production signing secret rotation.', $4)
       ON CONFLICT (id) DO UPDATE SET reason = EXCLUDED.reason`,
      ["00000000-0000-4000-8000-000000000601", ids.workspace, "00000000-0000-4000-8000-000000000405", daysAgo(3)],
    );
    await client.query(
      `INSERT INTO public.activities (id, workspace_id, actor_id, event_type, new_value, request_id, created_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, 'workspace.bootstrapped', jsonb_build_object('workspace', 'curve'), 'bootstrap:curve:1', now())
       ON CONFLICT DO NOTHING`,
      ["00000000-0000-4000-8000-000000000701", ids.workspace, adminId],
    );
    await client.query("COMMIT");
    console.log(JSON.stringify({ workspaceId: ids.workspace, workflowId: ids.workflow, adminEmail, generatedPassword, teamIds: ids.teams, policyStatus: "observing" }));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

bootstrap().catch((error: unknown) => {
  if (error && typeof error === "object") {
    const databaseError = error as { message?: string; code?: string; position?: string; detail?: string };
    console.error(JSON.stringify({ message: databaseError.message, code: databaseError.code, position: databaseError.position, detail: databaseError.detail }));
  } else console.error(error);
  process.exitCode = 1;
});
