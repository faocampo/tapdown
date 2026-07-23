-- Keep replay lookups and bounded cleanup efficient as command history grows.
create index if not exists idempotency_keys_workspace_expiry_idx
  on public.idempotency_keys (workspace_id, expires_at);

comment on index public.idempotency_keys_workspace_expiry_idx is
  'Supports transactional expiry cleanup and retention diagnostics for idempotency replays.';
