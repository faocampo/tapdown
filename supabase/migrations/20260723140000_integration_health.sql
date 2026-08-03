alter table public.integrations
  add column if not exists owner_id uuid,
  add column if not exists scopes jsonb not null default '[]'::jsonb,
  add column if not exists last_success_at timestamptz,
  add column if not exists last_failure_at timestamptz,
  add column if not exists last_error_class text,
  add column if not exists cursor text,
  add column if not exists secret_rotation_due_at timestamptz;

alter table public.webhook_events
  add column if not exists workspace_id uuid,
  add column if not exists normalized_payload jsonb,
  add column if not exists verification_result text not null default 'verified',
  add column if not exists verified_at timestamptz,
  add column if not exists failure_class text,
  add column if not exists error_message text;

update public.webhook_events event
set workspace_id = integration.workspace_id
from public.integrations integration
where integration.id = event.integration_id
  and event.workspace_id is null;

alter table public.webhook_events alter column workspace_id set not null;
create index if not exists integrations_workspace_id_status_provider_idx
  on public.integrations (workspace_id, status, provider);
create index if not exists webhook_events_workspace_id_status_received_at_idx
  on public.webhook_events (workspace_id, status, received_at);
