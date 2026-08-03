-- Persist bounded integration artifacts, Slack associations, and provider
-- delivery receipts while tightening notification recipient/scope isolation.

CREATE TABLE IF NOT EXISTS public.integration_artifacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  integration_id uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  webhook_event_id uuid REFERENCES public.webhook_events(id) ON DELETE SET NULL,
  provider text NOT NULL,
  kind text NOT NULL,
  external_id text NOT NULL,
  parent_external_id text,
  repository_external_id text,
  ref text,
  status text,
  url text,
  occurred_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT integration_artifacts_workspace_provider_kind_external_key
    UNIQUE (workspace_id, provider, kind, external_id)
);

CREATE TABLE IF NOT EXISTS public.integration_artifact_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  artifact_id uuid NOT NULL REFERENCES public.integration_artifacts(id) ON DELETE CASCADE,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT integration_artifact_links_artifact_target_key
    UNIQUE (artifact_id, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS public.slack_thread_associations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  integration_id uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  webhook_event_id uuid REFERENCES public.webhook_events(id) ON DELETE SET NULL,
  channel_id text NOT NULL,
  thread_ts text NOT NULL,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  team_id uuid,
  subscription_outcome text,
  last_provider_event_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT slack_thread_associations_target_key
    UNIQUE (workspace_id, integration_id, channel_id, thread_ts, target_type, target_id)
);

CREATE TABLE IF NOT EXISTS public.integration_delivery_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  integration_id uuid NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  outbox_event_id uuid NOT NULL UNIQUE REFERENCES public.outbox_events(id) ON DELETE CASCADE,
  provider text NOT NULL,
  destination_hash text NOT NULL,
  outcome text NOT NULL,
  response_class text,
  provider_message_id text,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz,
  delivered_at timestamptz,
  dead_letter_at timestamptz,
  last_error_class text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS integration_artifacts_provider_kind_occurred_idx
  ON public.integration_artifacts(workspace_id, provider, kind, occurred_at DESC);
CREATE INDEX IF NOT EXISTS integration_artifacts_repository_ref_idx
  ON public.integration_artifacts(workspace_id, repository_external_id, ref);
CREATE INDEX IF NOT EXISTS integration_artifacts_webhook_idx
  ON public.integration_artifacts(integration_id, webhook_event_id);
CREATE INDEX IF NOT EXISTS integration_artifact_links_target_idx
  ON public.integration_artifact_links(workspace_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS slack_thread_associations_target_idx
  ON public.slack_thread_associations(workspace_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS slack_thread_associations_subscription_idx
  ON public.slack_thread_associations(workspace_id, team_id, subscription_outcome);
CREATE INDEX IF NOT EXISTS integration_delivery_receipts_status_idx
  ON public.integration_delivery_receipts(workspace_id, provider, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS integration_delivery_receipts_outcome_idx
  ON public.integration_delivery_receipts(workspace_id, integration_id, outcome, updated_at DESC);

CREATE OR REPLACE FUNCTION public.curve_can_use_notification_scope(
  target_workspace_id uuid,
  target_user_id uuid,
  target_scope_type text,
  target_scope_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT target_user_id = public.current_actor_id()
    AND EXISTS (
      SELECT 1
      FROM public.memberships membership
      WHERE membership.workspace_id = target_workspace_id
        AND membership.user_id = target_user_id
        AND membership.status::text = 'active'
    )
    AND (
      (target_scope_type = 'user' AND target_scope_id IS NULL)
      OR (
        target_scope_type = 'team'
        AND EXISTS (
          SELECT 1
          FROM public.team_memberships team_membership
          JOIN public.teams team ON team.id = team_membership.team_id
          WHERE team_membership.team_id = target_scope_id
            AND team_membership.user_id = target_user_id
            AND team.workspace_id = target_workspace_id
        )
      )
      OR (
        target_scope_type = 'view'
        AND EXISTS (
          SELECT 1
          FROM public.saved_views view
          WHERE view.id = target_scope_id
            AND view.workspace_id = target_workspace_id
            AND (
              view.owner_id = target_user_id
              OR (
                view.visibility::text <> 'private'
                AND (
                  view.team_id IS NULL
                  OR EXISTS (
                    SELECT 1
                    FROM public.team_memberships team_membership
                    WHERE team_membership.team_id = view.team_id
                      AND team_membership.user_id = target_user_id
                  )
                )
              )
            )
        )
      )
    );
$$;

CREATE OR REPLACE FUNCTION public.curve_can_read_notification_record(
  target_workspace_id uuid,
  target_recipient_id uuid,
  target_team_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.memberships membership
    WHERE membership.workspace_id = target_workspace_id
      AND membership.user_id = public.current_actor_id()
      AND membership.status::text = 'active'
      AND (
        membership.role::text = 'admin'
        OR target_recipient_id = public.current_actor_id()
        OR (
          target_recipient_id IS NULL
          AND (
            target_team_id IS NULL
            OR EXISTS (
              SELECT 1
              FROM public.team_memberships team_membership
              JOIN public.teams team ON team.id = team_membership.team_id
              WHERE team_membership.team_id = target_team_id
                AND team_membership.user_id = public.current_actor_id()
                AND team.workspace_id = target_workspace_id
            )
          )
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.curve_can_use_notification_scope(uuid, uuid, text, uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.curve_can_read_notification_record(uuid, uuid, uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.curve_can_use_notification_scope(uuid, uuid, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.curve_can_read_notification_record(uuid, uuid, uuid) TO authenticated, service_role;

DO $$
DECLARE
  table_name text;
  role_name text;
  policy_suffix text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'integration_artifacts',
    'integration_artifact_links',
    'slack_thread_associations',
    'integration_delivery_receipts'
  ] LOOP
    EXECUTE format('alter table public.%I enable row level security', table_name);
    EXECUTE format('alter table public.%I force row level security', table_name);
    EXECUTE format('revoke all on table public.%I from anon, authenticated', table_name);
    EXECUTE format('drop policy if exists curve_server_only on public.%I', table_name);
    EXECUTE format(
      'create policy curve_server_only on public.%I for all to authenticated using (false) with check (false)',
      table_name
    );
    FOREACH role_name IN ARRAY ARRAY['curve_web', 'curve_worker', 'curve-web', 'curve-worker'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
        EXECUTE format('grant select, insert, update, delete on table public.%I to %I', table_name, role_name);
        policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
        EXECUTE format('drop policy if exists curve_runtime_%s on public.%I', policy_suffix, table_name);
        EXECUTE format(
          'create policy curve_runtime_%s on public.%I for all to %I using (workspace_id = public.current_workspace_id()) with check (workspace_id = public.current_workspace_id())',
          policy_suffix,
          table_name,
          role_name
        );
      END IF;
    END LOOP;
  END LOOP;

  FOREACH role_name IN ARRAY ARRAY['curve_web', 'curve-web'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      policy_suffix := regexp_replace(role_name, '[^a-zA-Z0-9]+', '_', 'g') || '_' || substr(md5(role_name), 1, 8);
      EXECUTE format('grant execute on function public.curve_can_use_notification_scope(uuid, uuid, text, uuid) to %I', role_name);
      EXECUTE format('grant execute on function public.curve_can_read_notification_record(uuid, uuid, uuid) to %I', role_name);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.notification_preferences', policy_suffix);
      EXECUTE format('drop policy if exists curve_runtime_%s on public.kanban_notifications', policy_suffix);
      EXECUTE format(
        'create policy curve_notification_preferences_%s on public.notification_preferences for all to %I using (public.curve_can_use_notification_scope(workspace_id, user_id, scope_type, scope_id)) with check (public.curve_can_use_notification_scope(workspace_id, user_id, scope_type, scope_id))',
        policy_suffix,
        role_name
      );
      EXECUTE format(
        'create policy curve_notifications_%s on public.kanban_notifications for all to %I using (public.curve_can_read_notification_record(workspace_id, recipient_id, team_id)) with check (public.curve_can_read_notification_record(workspace_id, recipient_id, team_id))',
        policy_suffix,
        role_name
      );
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS curve_workspace_read ON public.notification_preferences;
DROP POLICY IF EXISTS notification_preferences_workspace_member_read ON public.notification_preferences;
DROP POLICY IF EXISTS curve_notification_preferences_actor ON public.notification_preferences;
CREATE POLICY curve_notification_preferences_actor ON public.notification_preferences
  FOR ALL TO authenticated
  USING (public.curve_can_use_notification_scope(workspace_id, user_id, scope_type, scope_id))
  WITH CHECK (public.curve_can_use_notification_scope(workspace_id, user_id, scope_type, scope_id));

DROP POLICY IF EXISTS curve_kanban_notifications_read ON public.kanban_notifications;
DROP POLICY IF EXISTS curve_workspace_read ON public.kanban_notifications;
DROP POLICY IF EXISTS kanban_notifications_workspace_member_read ON public.kanban_notifications;
CREATE POLICY curve_kanban_notifications_actor ON public.kanban_notifications
  FOR SELECT TO authenticated
  USING (public.curve_can_read_notification_record(workspace_id, recipient_id, team_id));
