# Security and non-functional requirements

## Authentication and authorization

- Use Supabase Auth Google OAuth with exact production/staging redirect allow lists, server-side session validation, secure cookies, and domain-restricted access if the organization uses a Google Workspace domain. Supabase documents Google OAuth configuration and callback requirements at [Login with Google](https://supabase.com/docs/guides/auth/social-login/auth-google).
- Roles: `admin` manages workspace, integrations, and all teams; `manager` manages assigned teams/projects/workflows; `member` creates and updates permitted workspace/team work. External collaboration is absent from v1.
- Enforce authorization in server services and database RLS. Every exposed-schema table enables RLS and has explicit workspace-membership policies; index policy join columns. Keep service-role credentials server-only. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- Use Zod schemas at all browser/API/MCP/webhook boundaries. Validate workspace ownership for every foreign key and prevent mass assignment through explicit command schemas.

## Baseline application protections

- HTTPS-only, HSTS, restrictive Content Security Policy, CSRF protection for cookie-backed mutations, `HttpOnly`/`Secure`/`SameSite=Lax` session cookies, origin checks, output sanitization, and attachment allowlist/size/malware scanning workflow.
- Encrypt provider tokens at rest using KMS-backed envelope encryption; rotate webhook/OAuth secrets; redact secrets from logs/traces/errors.
- Verify GitLab and Slack webhook authenticity before parsing payload; rate-limit login, API, search, webhook, MCP, and AI endpoints. Store only token hashes for API keys.
- Audit privileged actions: integration changes, member/role changes, workflow changes, imports, exports, AI-confirmed writes, and API/MCP mutations.

## Performance targets

| User journey | Target |
| --- | --- |
| Authenticated page navigation | p95 server response ≤ 500 ms, excluding asset download |
| Issue create/update/transition | p95 ≤ 700 ms; activity visible on refresh immediately |
| Filtered issue list/board (up to 500 results) | p95 ≤ 800 ms |
| Search first result | p95 ≤ 1 s |
| Dashboard | p95 ≤ 1.5 s, with pre-aggregated/query-efficient cards |
| GitLab/Slack webhook acknowledgment | p95 ≤ 2 s; processing asynchronous |
| Realtime visible update | p95 ≤ 3 s after successful mutation |

Measure client Web Vitals, server latency, database query duration, queue lag, external API failures, and job retry/dead-letter counts. Alert on SLO breach, auth failures, webhook verification failures, queue lag, and error-rate thresholds.

## Reliability and backup

- Target 99.5% monthly availability for core work management, excluding declared maintenance.
- Daily database backup and point-in-time recovery configuration follow the selected Supabase plan; verify restore procedure quarterly in staging.
- Use health checks, graceful worker shutdown, idempotent jobs, exponential retries, and dead-letter investigation workflow. Integration failure must preserve core work-management availability.
