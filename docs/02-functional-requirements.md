# Functional requirements

Use requirement IDs in implementation tickets and automated acceptance tests.

## Workspace and administration

- **FR-ADM-01**: A workspace admin can create teams, invite authenticated Google users, set `admin`, `manager`, or `member` workspace role, and remove memberships.
- **FR-ADM-02**: A team manager can manage that team's memberships, workflow templates, labels, issue templates, and project defaults.
- **FR-ADM-03**: A workflow template defines ordered states, categories, colours, and permitted transitions. The system blocks a disallowed transition and records every allowed transition in activity.
- **FR-ADM-04**: Labels are workspace-scoped, uniquely named case-insensitively, colour-coded, and usable on issues and projects.

## Initiatives, projects, and issues

- **FR-WORK-01**: Users with team access can create, read, update, archive, and restore initiatives and projects according to role permissions.
- **FR-WORK-02**: Issue creation requires title, team, and workflow state. It generates an immutable human identifier `<TEAM_KEY>-<number>`.
- **FR-WORK-03**: An issue supports all fields listed in the product specification, multi-assignee assignment, rich text description/comments, attachments, and typed links.
- **FR-WORK-04**: Parent/sub-issue relationships cannot cross workspaces, cannot create cycles, and inherit no state automatically.
- **FR-WORK-05**: Changing state, assignees, priority, project, parent, date, or content creates an activity event with actor, timestamp, old value, and new value.
- **FR-WORK-06**: Closing an issue shows a confirmation only when open sub-issues exist; confirming preserves their states and records an activity event.
- **FR-WORK-07**: Project and initiative progress follow the selected progress mode and are recalculated asynchronously after constituent changes; UI displays the latest persisted value.

## Views, filters, and dashboard

- **FR-VIEW-01**: Board groups issues by workflow state and supports keyboard-accessible drag/drop only across allowed transitions.
- **FR-VIEW-02**: List supports sort, filter, column visibility, grouping, pagination, and bulk update for authorized fields.
- **FR-VIEW-03**: Roadmap renders initiatives/projects as dated bars, supports zoom levels, reveals progress/state/owners, and has a deterministic lane order.
- **FR-VIEW-04**: A filter supports AND groups, OR clauses within a group, fields for team, initiative, project, state, priority, assignee, label, due date, and updated date. Users can save personal views; managers can publish team views.
- **FR-DASH-01**: v1 dashboard contains open work by state, open work by priority, blocked issue count, overdue issue count, issue throughput over 7/30 days, and project/initiative progress. Each card routes to its underlying filtered view.

## Collaboration, search, and notifications

- **FR-COL-01**: Users can comment, edit their own comment, mention workspace users, and receive an in-app notification for direct mentions, assignment, state changes to followed work, and integration events.
- **FR-SRC-01**: Search accepts text plus filters, returns issues/projects/initiatives/comments permitted to the caller, ranks exact identifier/title matches above content matches, and highlights matched text.
- **FR-NOT-01**: Notification preferences are user-controlled by event type and channel; delivery is idempotent and records delivery status.

## Integration, API, MCP, and AI

- **FR-INT-01**: GitLab connection supports repository selection, signed webhooks, issue-key extraction from branch/commit/MR text, linked GitLab objects, and configured Slack notifications.
- **FR-INT-02**: Slack connection supports OAuth installation, signed event/action requests, notification posts, and actions to create an issue or update an existing issue after authorization.
- **FR-API-01**: API uses OAuth/JWT identity, workspace-scoped authorization, pagination, filtering, idempotency keys for creates, request IDs, and stable error format.
- **FR-MCP-01**: MCP exposes read-only discovery tools by default; mutation tools require explicit caller confirmation parameter and the same authorization service as the web/API path.
- **FR-AI-01**: AI can summarize an issue/project, propose title/description/labels/priority, extract action items from comments, and answer workspace-grounded questions. It cannot mutate records until the user reviews and confirms a structured proposed change.
