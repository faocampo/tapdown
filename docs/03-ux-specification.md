# Experience specification

## Product principles

- Make the next useful action visible within the current context.
- Preserve context: the issue detail panel opens over a view and URL state makes it shareable.
- Make keyboard operation first-class: `c` create issue, `/` search, `g then i` issues, `g then r` roadmap; shortcut overlay via `?`.
- Every state colour has text/icon support and all operations expose accessible names, focus order, errors, and live announcements.

## Application shell and routes

| Route | Content | Primary actions |
| --- | --- | --- |
| `/w/[workspace]/my-work` | Assigned, created, and mentioned work | Create issue; change state |
| `/w/[workspace]/issues` | List or board selected by saved view | Filter, group, bulk edit, open issue |
| `/w/[workspace]/issues/[identifier]` | Detail panel/page | Edit fields, comment, link PR, sub-issue |
| `/w/[workspace]/initiatives` | Initiative directory | Create/filter initiative |
| `/w/[workspace]/initiatives/[id]` | Initiative overview and projects | Set dates/progress, open roadmap |
| `/w/[workspace]/projects/[id]` | Project health, issues, activity | Update status/progress |
| `/w/[workspace]/roadmap` | Gantt-style initiative/project planning | Zoom, filter, drill into work |
| `/w/[workspace]/dashboard` | Standard metrics | Drill through to filtered work |
| `/w/[workspace]/settings/*` | Members, teams, workflows, integrations | Administer |

## Core flows

### Create and advance an issue

1. User presses `c`, selects team/project (defaults from current view), enters title and optional description.
2. System assigns the first state in the workflow's `backlog` category, validates permissions, writes issue/activity, and opens detail.
3. User updates state in the command menu or board drag/drop; invalid transition communicates the allowable path.
4. Side panel keeps comments, linked GitLab activity, attachments, and history visible.

### Plan a roadmap

1. Manager creates an initiative and projects, enters owner/date range/progress mode.
2. Roadmap defaults to active initiatives, ordered by target start then name; projects render in initiative lanes.
3. Hover exposes dates, state, progress, and blockers; clicking opens an overview without losing time scale/filter state.

### Find and act

1. `/` opens search within the workspace; searching an identifier resolves directly.
2. Results group by entity with accessible keyboard navigation.
3. Enter opens detail; command actions use the normal permission and audit path.

## UI components

Build with shadcn/ui primitives and a local domain layer: `IssueCard`, `IssueProperty`, `WorkflowStateBadge`, `PriorityIcon`, `AssigneeAvatars`, `FilterBuilder`, `SavedViewMenu`, `RoadmapBar`, `ProgressControl`, `ActivityFeed`, and `IntegrationLink`. Keep domain components independent of data-fetching implementation.

## Responsive and quality requirements

- Optimize layout for 1280–1728 px widths; support 1024 px minimum with a collapsible navigation rail.
- Use optimistic updates only with rollback/error UI and server reconciliation.
- Preserve filter/view state in URL search parameters.
- Meet WCAG 2.2 AA for keyboard, contrast, focus, labels, semantic structure, and reduced motion.
