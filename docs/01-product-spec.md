# Product specification

## Objective

Give product managers, engineering managers, and individual contributors a single internal system, Curve, to plan strategic initiatives, execute projects, track work through configurable delivery workflows, collaborate in context, and connect delivery signals from GitLab and Slack.

## Personas and jobs

| Persona | Primary jobs | Success signal |
| --- | --- | --- |
| Individual contributor | Find assigned work, understand context, update progress, collaborate, connect code changes | Work can move from creation to done with no side channel required |
| Engineering manager | Configure team flow, see blockers and delivery health, balance ownership | Board and dashboard expose active work, age, blockers, and progress |
| Product manager | Translate initiatives into projects and issues, plan roadmap, communicate status | Initiative roadmap and project progress stay current from work completion |

## In scope

- Workspace, teams, memberships, roles, configurable workflow templates and labels.
- Initiative → project → issue → sub-issue hierarchy; parent issues support unlimited nesting only when explicitly enabled, otherwise one sub-issue depth in v1.
- Product Development and Product & Tech Support workflow templates.
- Issue fields: identifier, title, rich description, state, priority, assignees, team, initiative/project, parent, labels, estimate, due date, attachments, external links, GitLab links, comments, activity.
- Board, list, and Gantt-style roadmap views with shareable saved filters.
- Manual or completion-derived project/initiative progress.
- Workspace search, comments, in-app notifications, dashboard, GitLab/Slack/Google Workspace/Figma connections, API/MCP, and constrained AI assistant.

## Deferred backlog

- Native/mobile apps, external guests, advanced analytics, cycles/sprints, capacity/velocity, public sharing, granular compliance programs, and automated ClickUp API migration.

## Hierarchy and ownership

```mermaid
flowchart TD
  W[Workspace] --> T[Team]
  W --> I[Initiative]
  I --> P[Project]
  T --> P
  P --> X[Issue]
  X --> S[Sub-issue]
  T --> X
```

Every project belongs to exactly one team and may belong to one initiative. Every issue belongs to exactly one team; a project is optional for support tickets. All data belongs to one workspace.

## Workflows

### Product Development

`Backlog → Ready to go → Scoping → Solution design → Development → Staging → Shipped & Monitoring → Done`

`Blocked` is a state reachable from every non-terminal state; it returns to the prior active state selected by the actor. `Done` is terminal except for a manager/admin reopen action.

### Product & Tech Support

`Backlog → Triage → Development → Testing → Released & Monitoring → Done`

`Blocked` follows the same rule. Projects select one template; admins can create compatible templates, states, ordering, colours, categories, and allowed transitions. States use categories `backlog`, `unstarted`, `started`, `completed`, `cancelled`; status names never drive business logic.

## Progress rules

- `manual`: owner enters 0–100; completion is not inferred.
- `automatic`: completed descendant issues / all non-cancelled descendant issues × 100, rounded to an integer; issues with no descendants have weight 1.
- Projects use their issues. Initiatives aggregate projects weighted by their eligible issue count; manual child projects contribute their manual percentage with weight 1.
- A completed project or initiative renders 100%, while a cancelled entity is excluded from automatic denominators.

## Acceptance criteria

1. An administrator can manually recreate ClickUp spaces as initiatives, task lists as projects, and tasks as issues with statuses, assignments, priorities, content, attachments, and links preserved.
2. A user can quickly create, find, update, and discuss work through a coherent desktop-first interface.
3. Google login, server-side authorization, data isolation, secure webhooks, and protected secrets establish baseline application security.
4. Board, list, and roadmap views expose roadmap stages and status across initiatives and projects.
5. GitLab events link code activity to issues; Slack supports notifications and interactive updates in both directions.
