import type { Initiative, Issue, Person, Project, Team, Workflow } from "../domain/types";

export const people: Person[] = [
  { id: "u1", name: "Federico Ocampo", email: "federico@curve.dev", initials: "FO", color: "#5b5ce2" },
  { id: "u2", name: "Maya Chen", email: "maya@curve.dev", initials: "MC", color: "#d946ef" },
  { id: "u3", name: "Noah Williams", email: "noah@curve.dev", initials: "NW", color: "#0ea5e9" },
  { id: "u4", name: "Priya Nair", email: "priya@curve.dev", initials: "PN", color: "#f97316" },
  { id: "u5", name: "Theo Martin", email: "theo@curve.dev", initials: "TM", color: "#22c55e" },
  { id: "u6", name: "Sofia Rossi", email: "sofia@curve.dev", initials: "SR", color: "#e11d48" },
];

const developmentStates = [
  { id: "dev-backlog", name: "Backlog", category: "backlog" as const, color: "#8a8f98", position: 0 },
  { id: "dev-ready", name: "Ready to go", category: "unstarted" as const, color: "#a78bfa", position: 1 },
  { id: "dev-scoping", name: "Scoping", category: "started" as const, color: "#60a5fa", position: 2 },
  { id: "dev-design", name: "Solution design", category: "started" as const, color: "#c084fc", position: 3 },
  { id: "dev-development", name: "Development", category: "started" as const, color: "#6366f1", position: 4 },
  { id: "dev-staging", name: "Staging", category: "started" as const, color: "#f59e0b", position: 5 },
  { id: "dev-monitoring", name: "Shipped & Monitoring", category: "started" as const, color: "#14b8a6", position: 6 },
  { id: "dev-done", name: "Done", category: "completed" as const, color: "#22c55e", position: 7 },
  { id: "dev-blocked", name: "Blocked", category: "started" as const, color: "#ef4444", position: 8 },
];

export const developmentWorkflow: Workflow = {
  id: "wf-development",
  name: "Product Development",
  states: developmentStates,
  transitions: developmentStates.flatMap((state, index) => {
    const transitions = [] as Array<{ from: string; to: string }>;
    if (index < 7) transitions.push({ from: state.id, to: developmentStates[index + 1].id });
    if (state.category !== "completed" && state.id !== "dev-blocked") transitions.push({ from: state.id, to: "dev-blocked" });
    if (state.id === "dev-blocked") transitions.push(...developmentStates.slice(0, 7).map((target) => ({ from: state.id, to: target.id })));
    if (state.id === "dev-done") transitions.push({ from: state.id, to: "dev-monitoring" });
    return transitions;
  }),
};

export const teams: Team[] = [
  { id: "team-web", key: "WEB", name: "Web", color: "#6366f1", workflowId: developmentWorkflow.id },
  { id: "team-api", key: "API", name: "Backend", color: "#0ea5e9", workflowId: developmentWorkflow.id },
  { id: "team-ios", key: "IOS", name: "iOS", color: "#8b5cf6", workflowId: developmentWorkflow.id },
  { id: "team-and", key: "AND", name: "Android", color: "#22c55e", workflowId: developmentWorkflow.id },
  { id: "team-data", key: "DATA", name: "Data Engineering", color: "#f59e0b", workflowId: developmentWorkflow.id },
  { id: "team-ai", key: "AI", name: "AI Engineering", color: "#ec4899", workflowId: developmentWorkflow.id },
];

export const projects: Project[] = [
  { id: "p1", name: "Next-generation navigation", summary: "A faster, calmer way to move through Curve.", teamId: "team-web", initiativeId: "i1", state: "active", health: "on_track", owner: people[1], startDate: "2026-07-01", targetDate: "2026-08-18", progressMode: "automatic", progress: 63 },
  { id: "p2", name: "Unified search", summary: "Workspace-wide search with filters and instant actions.", teamId: "team-api", initiativeId: "i1", state: "active", health: "at_risk", owner: people[2], startDate: "2026-07-10", targetDate: "2026-09-04", progressMode: "automatic", progress: 41 },
  { id: "p3", name: "Mobile foundations", summary: "Shared domain contracts for native experiences.", teamId: "team-ios", initiativeId: "i2", state: "active", health: "on_track", owner: people[3], startDate: "2026-06-15", targetDate: "2026-09-20", progressMode: "manual", progress: 54 },
  { id: "p4", name: "Delivery intelligence", summary: "Grounded summaries and proactive risk signals.", teamId: "team-ai", initiativeId: "i3", state: "planned", health: "on_track", owner: people[4], startDate: "2026-08-01", targetDate: "2026-10-30", progressMode: "automatic", progress: 16 },
  { id: "p5", name: "Reliable event pipeline", summary: "Idempotent integration and activity processing.", teamId: "team-data", initiativeId: "i3", state: "active", health: "off_track", owner: people[5], startDate: "2026-06-20", targetDate: "2026-08-28", progressMode: "automatic", progress: 36 },
];

export const initiatives: Initiative[] = [
  { id: "i1", name: "Frictionless planning", summary: "Make daily planning feel instant across every team.", state: "active", owner: people[0], startDate: "2026-07-01", targetDate: "2026-09-12", progressMode: "automatic", progress: 52, projectIds: ["p1", "p2"] },
  { id: "i2", name: "Curve everywhere", summary: "Bring consistent delivery context to every platform.", state: "active", owner: people[3], startDate: "2026-06-15", targetDate: "2026-09-20", progressMode: "automatic", progress: 54, projectIds: ["p3"] },
  { id: "i3", name: "Intelligent operations", summary: "Connect delivery signals and turn them into decisions.", state: "active", owner: people[4], startDate: "2026-06-20", targetDate: "2026-10-30", progressMode: "automatic", progress: 27, projectIds: ["p4", "p5"] },
];

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export const seedIssues: Issue[] = [
  {
    id: "issue-1", identifier: "WEB-248", title: "Create the new workspace navigation", description: "Replace the legacy rail with a compact, context-aware workspace navigation. Preserve keyboard access and current location through responsive transitions.", teamId: "team-web", projectId: "p1", stateId: "dev-development", priority: "urgent", assignees: [people[0], people[1]], labels: [{ id: "l1", name: "UX", color: "#8b5cf6" }], estimate: 8, dueDate: "2026-07-25", createdAt: daysAgo(11), updatedAt: daysAgo(0),
    comments: [{ id: "c1", author: people[1], body: "The compact rail prototype is ready. I’ve kept the selected team visible at every density.", createdAt: daysAgo(1) }, { id: "c2", author: people[0], body: "Great. I’ll wire the keyboard paths and finish the responsive states today.", createdAt: daysAgo(0) }],
    activities: [{ id: "a1", actor: people[0], action: "changed state", detail: "Solution design → Development", createdAt: daysAgo(2) }],
    gitlabLinks: [{ type: "merge_request", title: "!842 New workspace navigation", status: "3 checks passing", url: "https://gitlab.com" }],
  },
  { id: "issue-2", identifier: "API-181", title: "Rank exact issue matches above descriptions", description: "Tune Postgres FTS ranking so identifiers and exact title matches are deterministic.", teamId: "team-api", projectId: "p2", stateId: "dev-staging", priority: "high", assignees: [people[2]], labels: [{ id: "l2", name: "Search", color: "#0ea5e9" }], estimate: 5, dueDate: "2026-07-23", createdAt: daysAgo(14), updatedAt: daysAgo(1), comments: [], activities: [] },
  { id: "issue-3", identifier: "AI-94", title: "Show sources in workspace answers", description: "Return entity citations with every grounded answer and expose uncertainty when context is missing.", teamId: "team-ai", projectId: "p4", stateId: "dev-design", priority: "medium", assignees: [people[4]], labels: [{ id: "l3", name: "AI", color: "#ec4899" }], estimate: 3, dueDate: "2026-08-06", createdAt: daysAgo(7), updatedAt: daysAgo(1), comments: [], activities: [] },
  { id: "issue-4", identifier: "DATA-76", title: "Make webhook delivery idempotent", description: "Persist provider event IDs before enqueueing and expose failed deliveries for replay.", teamId: "team-data", projectId: "p5", stateId: "dev-blocked", priority: "urgent", assignees: [people[5]], labels: [{ id: "l4", name: "Reliability", color: "#f59e0b" }], estimate: 8, dueDate: "2026-07-18", createdAt: daysAgo(18), updatedAt: daysAgo(3), blockedReason: "Waiting for production signing secret rotation", comments: [], activities: [] },
  { id: "issue-5", identifier: "IOS-132", title: "Define shared issue deep-link contract", description: "Document and implement deep links for issue, project, and roadmap routes.", teamId: "team-ios", projectId: "p3", stateId: "dev-ready", priority: "medium", assignees: [people[3]], labels: [{ id: "l5", name: "Mobile", color: "#22c55e" }], estimate: 3, dueDate: "2026-07-30", createdAt: daysAgo(4), updatedAt: daysAgo(2), comments: [], activities: [] },
  { id: "issue-6", identifier: "WEB-251", title: "Add keyboard command palette", description: "Support create, search, navigation and contextual issue actions.", teamId: "team-web", projectId: "p1", stateId: "dev-ready", priority: "high", assignees: [people[0]], labels: [{ id: "l1", name: "UX", color: "#8b5cf6" }], estimate: 5, dueDate: "2026-08-01", createdAt: daysAgo(5), updatedAt: daysAgo(1), comments: [], activities: [] },
  { id: "issue-7", identifier: "API-186", title: "Add saved filter visibility rules", description: "Personal views remain private; managers can publish team views.", teamId: "team-api", projectId: "p2", stateId: "dev-scoping", priority: "low", assignees: [people[2]], labels: [{ id: "l6", name: "Permissions", color: "#64748b" }], estimate: 2, createdAt: daysAgo(3), updatedAt: daysAgo(1), comments: [], activities: [] },
  { id: "issue-8", identifier: "AND-88", title: "Align Android workflow state models", description: "Use category-based state semantics across native clients.", teamId: "team-and", stateId: "dev-backlog", priority: "none", assignees: [], labels: [{ id: "l5", name: "Mobile", color: "#22c55e" }], createdAt: daysAgo(2), updatedAt: daysAgo(2), comments: [], activities: [] },
  { id: "issue-9", identifier: "WEB-230", title: "Ship project health indicators", description: "Add on-track, at-risk and off-track health to project headers.", teamId: "team-web", projectId: "p1", stateId: "dev-done", priority: "medium", assignees: [people[1]], labels: [{ id: "l7", name: "Projects", color: "#6366f1" }], estimate: 3, createdAt: daysAgo(20), updatedAt: daysAgo(4), comments: [], activities: [] },
  { id: "issue-10", identifier: "DATA-82", title: "Reconcile missed merge request events", description: "Schedule reconciliation for configured repositories and open merge requests.", teamId: "team-data", projectId: "p5", stateId: "dev-development", priority: "high", assignees: [people[5], people[2]], labels: [{ id: "l4", name: "Reliability", color: "#f59e0b" }], estimate: 5, dueDate: "2026-07-29", createdAt: daysAgo(8), updatedAt: daysAgo(0), comments: [], activities: [] },
  { id: "issue-11", identifier: "AI-101", title: "Draft structured issue proposals", description: "Return field-level before and after values, requiring confirmation before mutation.", teamId: "team-ai", projectId: "p4", stateId: "dev-backlog", priority: "medium", assignees: [people[4]], labels: [{ id: "l3", name: "AI", color: "#ec4899" }], estimate: 5, dueDate: "2026-08-12", createdAt: daysAgo(2), updatedAt: daysAgo(0), comments: [], activities: [] },
  { id: "issue-12", identifier: "WEB-244", title: "Preserve filters in URL state", description: "Encode view, filters, grouping and selection in shareable URL parameters.", teamId: "team-web", projectId: "p1", stateId: "dev-monitoring", priority: "high", assignees: [people[1]], labels: [{ id: "l1", name: "UX", color: "#8b5cf6" }], estimate: 3, createdAt: daysAgo(12), updatedAt: daysAgo(1), comments: [], activities: [] },
];
