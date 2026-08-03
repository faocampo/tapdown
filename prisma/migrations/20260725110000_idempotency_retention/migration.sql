CREATE INDEX IF NOT EXISTS "idempotency_keys_workspace_expiry_idx"
ON "idempotency_keys"("workspace_id", "expires_at");
