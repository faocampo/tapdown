# Integrations and ClickUp migration

## GitLab

1. Admin authorizes GitLab and selects permitted groups/projects; persist encrypted tokens and repository configuration.
2. Users place issue identifiers in branch names, commits, and merge request titles/descriptions, e.g. `WEB-123-add-search`.
3. A signed GitLab webhook reaches a dedicated endpoint. Verify token/signature, persist idempotency record, enqueue processing, then link the event/MR/commit to recognized issue IDs.
4. Show linked branches, commits, pipelines, and MRs in issue detail. Do not transition issue state from a GitLab event until an administrator configures and enables that mapping.
5. Reconciliation job periodically fetches configured open MRs to repair missed webhook events.

Use GitLab project webhooks and event payloads as documented by [GitLab Docs — Webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/).

## Slack

1. Workspace admin installs a Slack app via OAuth and selects notification channels per team/project.
2. Send formatted notifications for assignments, mentions, blockers, selected state transitions, GitLab activity, and optional daily summaries. Each post has an issue deep link.
3. Receive signed Events API and interactivity requests; acknowledge quickly, enqueue work, then respond/update asynchronously.
4. Supported Slack actions: create a support issue from a message, open issue detail, assign self, set state using allowed transitions, add comment. Every action resolves Slack user → workspace user and runs normal authorization.

Follow [Slack Developer Docs — Events API](https://docs.slack.dev/apis/events-api/) for request verification and retry behaviour.

## Demand ingestion routing

Curve creates Demand Inbox items only from these explicit provider signals:

- Slack messages whose complete text is `Curve demand: <title>` or `Demand: <title>`. The title is normalized and limited to 240 characters. Ordinary Slack messages retain routing metadata, recognized Curve issue identifiers, and a payload hash without storing message text.
- GitLab issue webhooks with an `open` or `reopen` action. Curve retains the bounded issue title, issue URL, project/issue identifiers, event hash, and webhook identity without storing the issue description.

The active integration's `config` JSON supports:

```json
{
  "demandTeamId": "default-curve-team-uuid",
  "demandTeamByChannel": {
    "SLACK_CHANNEL_ID": "curve-team-uuid"
  },
  "demandTeamByProject": {
    "GITLAB_PROJECT_ID": "curve-team-uuid"
  },
  "userMappings": {
    "PROVIDER_USER_ID": "curve-user-uuid"
  }
}
```

Channel/project mappings take precedence over `demandTeamId`. Curve validates the configured team against the webhook workspace and ignores archived or cross-workspace targets; unresolved routing creates a workspace-level demand item for manager triage. Provider-user mappings, the active integration owner, then an active manager/administrator determine the audited creator identity. A per-source database lock and unique `demand_items.source_id` index make webhook retries, replays, and concurrent workers idempotent.

## Google Workspace and Figma

- **Google Workspace**: Google OAuth supplies initial login. Store Google Drive/Docs URLs as external links; optional later read scopes require explicit admin approval and must be separated from basic identity scopes.
- **Figma**: Store file/prototype URLs with title and thumbnail metadata in `external_links`; provide a `Figma` link type and embed only when Content Security Policy permits. v1 does not require Figma document sync.

## ClickUp manual migration

### Mapping

| ClickUp source | Curve target | Rules |
| --- | --- | --- |
| Space | Initiative | Name, description, owners, source ID/link, dates retained where supplied |
| Task list | Project | Attached to mapped initiative; choose team/workflow; preserve source ID/link |
| Task | Issue | Map title, description, status, priority, assignee(s), dates, attachments, links, comments where manually supplied |
| Subtask | Sub-issue | Preserve parent mapping after parent exists |
| Custom status | Workflow state | Create/match per chosen workflow, then map manually |

### Import workflow

1. Admin creates/matches teams and workflow states first.
2. In Import Center, upload a validated CSV/JSON manifest and attachment bundle references, or enter records through a guided form.
3. Display dry-run mapping, required-field errors, duplicate source IDs, unresolved assignees, and target counts; no data persists during dry run.
4. Commit in dependency order: initiatives → projects → issues → relationships → attachments/links/comments. Write `external_references(provider='clickup', external_id)` for every imported entity.
5. Produce an immutable import report with totals, skipped rows, error rows, and source→target IDs. A corrected run safely resumes/updates based on source identity.

### Acceptance dataset

Before release, import a representative sample containing every team, both workflows, at least one initiative with two projects, assigned/unassigned tasks, all priority levels, attachments, external links, nested sub-issues, and invalid rows. Compare source count and field-level mapping in the import report.
