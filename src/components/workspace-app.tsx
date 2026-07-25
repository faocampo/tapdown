"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, Blocks, Bot, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, CircleDot,
  Command, Filter, GitBranch, Inbox, LayoutDashboard, LayoutGrid, List, MessageSquare,
  MoreHorizontal, Plus, Road, Search, Settings, Sparkles, Target, User, Users, FileText, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { KanbanFlowView } from "@/components/kanban-flow";
import { ArchitectureView } from "@/components/architecture-view";
import { ReportsView } from "@/components/reports-view";
import { AgentRunPanel } from "@/components/agent-run-panel";
import { IssueViewControls, issueMatchesFilter } from "@/components/issue-view-controls";
import { DemandView as PersistedDemandView } from "@/components/demand-view";
import { ProjectUpdateComposer } from "@/components/project-update-composer";
import { NotificationsPopover } from "@/components/notifications-popover";
import { CustomerEvidenceView } from "@/components/customer-evidence-view";
import { CustomerInsightPanel } from "@/components/customer-insight-panel";
import { hasTextEntryFocus, resolveWorkspaceHotkey, type WorkspaceHotkeySequence } from "@/components/workspace-hotkeys";
import { useDialogFocus } from "@/components/ui/dialog-focus";
import { menuTargetIndex } from "@/components/ui/menu-navigation";
import { AvatarStack, HealthBadge, PriorityIcon, ProgressBar, WorkflowStateBadge } from "@/components/domain";
import { formatDate, isDateOnlyBefore } from "@/lib/utils";
import { parseFilterAst, serializeFilterAst, type FilterAst } from "@/modules/work/application/filter";
import { normalizeVisibleIssueFields, sortIssues } from "@/modules/work/application/issue-display";
import { parseIssueSelection, withIssueSelection } from "@/modules/work/application/issue-selection";
import { issueDraftKey, parseIssueDraft, type IssueDraft } from "@/modules/work/application/issue-draft";
import { dashboardQuickFilterUrl, hasQuickFilter, issueMatchesQuickFilter, QUICK_FILTER_PARAM_KEYS, readQuickFilterParams, type QuickFilterParams } from "@/modules/work/application/quick-filter";
import type { Comment, Initiative, Issue, Person, Priority, Project, Team, Workflow, WorkflowState } from "@/modules/work/domain/types";

const navItems = [
  { key: "my-work", label: "My work", icon: Inbox },
  { key: "issues", label: "Issues", icon: CircleDot },
  { key: "initiatives", label: "Initiatives", icon: Target },
  { key: "demand", label: "Demand inbox", icon: Inbox },
  { key: "roadmap", label: "Roadmap", icon: Road },
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "flow", label: "Kanban flow", icon: Blocks },
  { key: "architecture", label: "Architecture", icon: GitBranch },
  { key: "reports", label: "Reports", icon: FileText },
  { key: "evidence", label: "Customer evidence", icon: MessageSquare, managerOnly: true },
];

type CurrentUser = Person & { role: "admin" | "manager" | "member" };
const fallbackUser: CurrentUser = { id: "current-user", name: "Workspace member", email: "", initials: "WM", color: "#64748b", role: "member" };
type BootstrapData = { workspace: { id: string; slug: string; name: string; timezone: string }; actor: Person & { role: "admin" | "manager" | "member" }; capabilities: { canManagePolicies: boolean; canStartAgentRuns: boolean; canDeliverReports: boolean }; teams: Team[]; workflows: Workflow[] };
type ActionItem = { id: string; label: string; category: string; description: string; shortcut?: string; requiresResource: boolean; available?: boolean; disabledReason?: string; reversible?: boolean };
type IntegrationWebhookHealth = { id: string; providerEventId: string; status: string; attempts: number; receivedAt: string; processedAt?: string | null; verificationResult?: string; failureClass?: string | null; errorMessage?: string | null; replayAvailable?: boolean };
type IntegrationDeliveryHealth = { id: string; outcome: string; status: string; responseClass?: string | null; attempts: number; retryAt?: string | null; deliveredAt?: string | null; deadLetterAt?: string | null; lastErrorClass?: string | null; replayAvailable: boolean };
type IntegrationHealth = { id: string; provider: string; status: string; health?: "healthy" | "processing" | "degraded" | "needs_configuration"; credentialConfigured: boolean; ownerId?: string | null; scopes?: string[]; lastSuccessAt?: string; lastFailureAt?: string; lastErrorClass?: string | null; cursor?: string | null; secretRotationDueAt?: string | null; lastWebhook: IntegrationWebhookHealth | null; recentWebhooks?: IntegrationWebhookHealth[]; recentDeliveries?: IntegrationDeliveryHealth[] };
type IntegrationArtifactSummary = { id: string; kind: string; externalId: string; ref?: string | null; status?: string | null; url?: string | null; occurredAt?: string | null };
type DashboardData = { blockedCount: number; completedCount: number; rangeDays?: number; flow: { wip: number; throughput: number; previousThroughput: number; daily: Array<{ date: string; deliveries: number }>; dataQuality: "exact" | "unavailable" } };
type ProjectRollupData = { projectId: string; progressSource: "issues" | "manual"; progress: number; totalIssues: number; completedIssues: number; blockedIssues: number; issueIds: string[]; completedIssueIds: string[]; blockedIssueIds: string[]; datasetVersion: string };
type InitiativeRollupData = { initiativeId: string; progressSource: "projects" | "manual"; progress: number; totalProjects: number; projectIds: string[]; atRiskProjectIds: string[]; datasetVersion: string; projects: Array<{ id: string; progress: number; progressSource: "issues" | "manual"; totalIssues: number; completedIssues: number; blockedIssues: number; datasetVersion: string }> };
type UpdateStalenessData = { status: "missing" | "fresh" | "stale"; reasons: Array<"no_update" | "source_changed" | "elapsed">; ageSeconds: number | null; thresholdSeconds: number; latestUpdateId: string | null; snapshotDatasetVersion: string | null; currentDatasetVersion: string };
type ProjectUpdateData = { id: string; health?: string; changeSummary?: string; confidence?: number; createdAt?: string; sourceSnapshot?: { datasetVersion: string }; healthTransition?: { from: string; to: string } };
type ProjectDetailData = { id: string; version?: number; name: string; description?: string; summary?: string; state: string; health: "on_track" | "at_risk" | "off_track"; progressMode: "manual" | "automatic"; progress?: number; targetDate?: string | null; rollup: ProjectRollupData; currentSnapshotVersion: string; updateStaleness: UpdateStalenessData; latestUpdate?: ProjectUpdateData | null; issues: Issue[]; milestones?: Array<{ id: string; name?: string; title?: string; status?: string; targetDate?: string | null }>; risks?: Array<{ id: string; title?: string; description?: string; status?: string }>; decisions?: Array<{ id: string; title?: string; decision?: string; status?: string }>; updates?: ProjectUpdateData[] };
type InitiativeDetailData = { id: string; name: string; description?: string; summary?: string; state: string; version?: number; progressMode: "manual" | "automatic"; progress?: number; targetDate?: string | null; rollup: InitiativeRollupData; projects: Array<{ id: string; name: string; description?: string; state?: string; health?: string; progress?: number; targetDate?: string | null; rollup: ProjectRollupData; issues?: Issue[] }> };
const fallbackState = (id: string): WorkflowState => ({ id, name: "Unknown state", category: "unstarted", color: "#94a3b8", position: 0 });
const stateFor = (id: string, states: WorkflowState[]) => states.find((state) => state.id === id) ?? fallbackState(id);

export function WorkspaceApp({ workspaceSlug }: { workspaceSlug: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const section = pathname.split("/")[3] || "my-work";
  const [issues, setIssues] = useState<Issue[]>([]);
  const [issuesNextCursor, setIssuesNextCursor] = useState<string | null>(null);
  const [issuesLoadingMore, setIssuesLoadingMore] = useState(false);
  const [workspaceTeams, setWorkspaceTeams] = useState<Team[]>([]);
  const [workspaceWorkflows, setWorkspaceWorkflows] = useState<Workflow[]>([]);
  const [workspaceProjects, setWorkspaceProjects] = useState<Project[]>([]);
  const [workspaceInitiatives, setWorkspaceInitiatives] = useState<Initiative[]>([]);
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [currentUser, setCurrentUser] = useState<CurrentUser>(fallbackUser);
  const [workspace, setWorkspace] = useState<BootstrapData["workspace"]>(() => ({ id: "workspace-curve", name: "Curve", slug: workspaceSlug, timezone: "UTC" }));
  const [projectDetail, setProjectDetail] = useState<ProjectDetailData | null>(null);
  const [initiativeDetail, setInitiativeDetail] = useState<InitiativeDetailData | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<Issue | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [undoCommand, setUndoCommand] = useState<{ id: string; label: string } | null>(null);
  const issueTriggerRef = useRef<HTMLElement | null>(null);
  const issueHistoryEntryRef = useRef(false);
  const hotkeySequenceRef = useRef<WorkspaceHotkeySequence>(null);
  const workflowStates = useMemo(() => workspaceWorkflows.flatMap((workflow) => workflow.states), [workspaceWorkflows]);

  const selectIssue = useCallback((issue: Issue) => {
    issueTriggerRef.current = document.activeElement as HTMLElement;
    setSelectedIssue(issue);
    if (searchParams.get("selected") !== issue.id) {
      const query = new URLSearchParams(searchParams.toString()); query.set("selected", issue.id);
      issueHistoryEntryRef.current = true;
      router.push(`${pathname}?${query.toString()}`, { scroll: false });
    }
  }, [pathname, router, searchParams]);
  const closeIssue = useCallback(() => {
    setSelectedIssue(null);
    if (issueHistoryEntryRef.current) {
      issueHistoryEntryRef.current = false;
      router.back();
    } else {
      const query = new URLSearchParams(searchParams.toString()); query.delete("selected");
      router.replace(`${pathname}${query.toString() ? `?${query.toString()}` : ""}`, { scroll: false });
    }
    const trigger = issueTriggerRef.current;
    if (trigger && typeof trigger.focus === "function") {
      window.requestAnimationFrame(() => { if (trigger.isConnected) trigger.focus(); });
      issueTriggerRef.current = null;
    }
  }, [pathname, router, searchParams]);

  const announce = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 2400);
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(); params.set("page[size]", "100");
    if (section === "issues") {
      const query = searchParams.get("q"); const filter = searchParams.get("filter");
      if (query) params.set("q", query);
      if (filter) params.set("filter", filter);
    }
    void fetch(`/api/v1/issues?${params.toString()}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: Issue[]; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Issues could not be loaded.");
      if (active) { setIssues(body.data ?? []); setIssuesNextCursor((body as { meta?: { nextCursor?: string | null } }).meta?.nextCursor ?? null); }
    }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Issues could not be loaded."); });
    return () => { active = false; };
  }, [announce, section, searchParams]);

  const loadMoreIssues = useCallback(async () => {
    if (section !== "issues" || !issuesNextCursor || issuesLoadingMore) return;
    setIssuesLoadingMore(true);
    try {
      const params = new URLSearchParams({ "page[size]": "100", after: issuesNextCursor });
      const query = searchParams.get("q"); const filter = searchParams.get("filter");
      if (query) params.set("q", query); if (filter) params.set("filter", filter);
      const response = await fetch(`/api/v1/issues?${params.toString()}`, { cache: "no-store" });
      const body = await response.json() as { data?: Issue[]; meta?: { nextCursor?: string | null }; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "More issues could not be loaded.");
      setIssues((current) => { const existing = new Set(current.map((issue) => issue.id)); return [...current, ...(body.data ?? []).filter((issue) => !existing.has(issue.id))]; });
      setIssuesNextCursor(body.meta?.nextCursor ?? null);
    } catch (error) { announce(error instanceof Error ? error.message : "More issues could not be loaded."); }
    finally { setIssuesLoadingMore(false); }
  }, [announce, issuesLoadingMore, issuesNextCursor, searchParams, section]);

  useEffect(() => {
    const selected = searchParams.get("selected");
    if (!selected) {
      if (selectedIssue) queueMicrotask(() => setSelectedIssue(null));
      return;
    }
    const candidate = selectedIssue?.id !== selected ? issues.find((issue) => issue.id === selected) : undefined;
    if (candidate) queueMicrotask(() => setSelectedIssue(candidate));
  }, [issues, searchParams, selectedIssue]);

  useEffect(() => {
    let active = true;
    void Promise.all([fetch(`/api/v1/bootstrap?workspace=${encodeURIComponent(workspaceSlug)}`, { cache: "no-store" }), fetch("/api/v1/projects", { cache: "no-store" }), fetch("/api/v1/initiatives", { cache: "no-store" }), fetch("/api/v1/actions", { cache: "no-store" })]).then(async ([bootstrapResponse, projectsResponse, initiativesResponse, actionsResponse]) => {
      if (!bootstrapResponse.ok || !projectsResponse.ok || !initiativesResponse.ok || !actionsResponse.ok) throw new Error("Workspace context could not be loaded.");
      const [bootstrapBody, projectsBody, initiativesBody, actionsBody] = await Promise.all([bootstrapResponse.json(), projectsResponse.json(), initiativesResponse.json(), actionsResponse.json()]) as [{ data?: BootstrapData }, { data?: Project[] }, { data?: Initiative[] }, { data?: ActionItem[] }];
      if (active) { if (bootstrapBody.data?.workspace) setWorkspace((current) => ({ ...current, id: bootstrapBody.data!.workspace.id, name: bootstrapBody.data!.workspace.name })); setCurrentUser(bootstrapBody.data?.actor ?? fallbackUser); setWorkspaceTeams(bootstrapBody.data?.teams ?? []); setWorkspaceWorkflows(bootstrapBody.data?.workflows ?? []); setWorkspaceProjects(projectsBody.data ?? []); setWorkspaceInitiatives(initiativesBody.data ?? []); setActions(actionsBody.data ?? []); }
    }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Workspace context could not be loaded."); });
    return () => { active = false; };
  }, [announce, workspaceSlug]);

  useEffect(() => {
    const teamId = selectedIssue?.teamId ?? workspaceTeams[0]?.id;
    if (!teamId) return;
    let active = true;
    const params = new URLSearchParams({ teamId });
    if (selectedIssue?.id) params.set("resourceId", selectedIssue.id);
    void fetch(`/api/v1/actions?${params.toString()}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: ActionItem[] };
      if (active && response.ok) setActions(body.data ?? []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [selectedIssue?.id, selectedIssue?.teamId, workspaceTeams]);

  const dashboardRange = useMemo(() => {
    const raw = searchParams.get("range");
    const parsed = raw ? Number.parseInt(raw, 10) : 30;
    return [7, 30, 90].includes(parsed) ? parsed : 30;
  }, [searchParams]);

  useEffect(() => { let active = true; void fetch(`/api/v1/dashboard?range=${dashboardRange}`, { cache: "no-store" }).then(async (response) => { if (!response.ok) return; const body = await response.json() as { data?: DashboardData }; if (active && body.data) setDashboard(body.data); }).catch(() => undefined); return () => { active = false; }; }, [dashboardRange]);

  useEffect(() => {
    const projectId = section === "roadmap" ? searchParams.get("project") : null;
    const initiativeId = section === "initiatives" ? searchParams.get("initiative") : null;
    if (!projectId && !initiativeId) return;
    let active = true;
    const endpoint = projectId ? `/api/v1/projects/${projectId}` : `/api/v1/initiatives/${initiativeId}`;
    void fetch(endpoint, { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: ProjectDetailData | InitiativeDetailData; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Detail could not be loaded.");
      if (active && body.data) { if (projectId) setProjectDetail(body.data as ProjectDetailData); else setInitiativeDetail(body.data as InitiativeDetailData); }
    }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Detail could not be loaded."); });
    return () => { active = false; };
  }, [announce, searchParams, section]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shortcutHelpOpen) {
        const hotkey = resolveWorkspaceHotkey(event, hotkeySequenceRef.current);
        hotkeySequenceRef.current = hotkey.nextSequence;
        if (hotkey.command) event.preventDefault();
        if (hotkey.command === "create-issue") setCreateOpen(true);
        if (hotkey.command === "open-search") setSearchOpen(true);
        if (hotkey.command === "go-to-issues") router.push(`/w/${workspace.slug}/issues`);
        if (hotkey.command === "go-to-roadmap") router.push(`/w/${workspace.slug}/roadmap`);
        if (hotkey.command === "open-shortcut-help") setShortcutHelpOpen(true);
      }
      if (event.key === "Escape") { setCreateOpen(false); setSearchOpen(false); setShortcutHelpOpen(false); closeIssue(); }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (hasTextEntryFocus(event.target)) hotkeySequenceRef.current = null;
    };
    const clearSequence = () => { hotkeySequenceRef.current = null; };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", clearSequence);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", clearSequence);
    };
  }, [closeIssue, router, shortcutHelpOpen, workspace.slug]);

  const executeWorkspaceAction = async (actionId: string, input: unknown, resource: { teamId?: string; id?: string } = {}) => {
    const response = await fetch("/api/v1/actions", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ actionId, input, resource }) });
    const body = await response.json() as { data?: unknown; undoId?: string; error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? `${actionId} failed.`);
    if (body.undoId) setUndoCommand({ id: body.undoId, label: actionId === "issue.update" ? "Issue updated" : "Change applied" });
    return body.data;
  };

  const addIssue = async (draft: { title: string; teamId: string; priority: Priority; description: string }) => {
    try {
      const data = await executeWorkspaceAction("issue.create", { teamId: draft.teamId, title: draft.title, description: draft.description, priority: draft.priority, assigneeIds: [], labelIds: [] }, { teamId: draft.teamId });
      const created = data as Issue;
      if (!created?.id) throw new Error("Issue creation returned no issue.");
      setIssues((current) => [created, ...current]); setCreateOpen(false); setSelectedIssue(created); announce(`${created.identifier} created`); return true;
    } catch (error) { announce(error instanceof Error ? error.message : "Issue creation failed."); return false; }
  };

  const updateIssueState = async (issueId: string, stateId: string) => {
    const original = issues.find((issue) => issue.id === issueId);
    if (!original) return;
    const optimistic = { ...original, stateId, updatedAt: new Date().toISOString() };
    setIssues((current) => current.map((issue) => issue.id === issueId ? optimistic : issue));
    setSelectedIssue((current) => current?.id === issueId ? optimistic : current);
    try {
      const data = await executeWorkspaceAction("issue.transition", { issueId, toStateId: stateId, expectedVersion: original.version ?? 1 }, { teamId: original.teamId, id: issueId }) as { issue?: Issue };
      const updated = data.issue;
      if (updated) { setIssues((current) => current.map((issue) => issue.id === issueId ? updated : issue)); setSelectedIssue((current) => current?.id === issueId ? updated : current); }
      announce(`Issue moved to ${stateFor(stateId, workflowStates).name}`);
    } catch (error) {
      setIssues((current) => current.map((issue) => issue.id === issueId ? original : issue));
      setSelectedIssue((current) => current?.id === issueId ? original : current);
      announce(error instanceof Error ? `${error.message} The board was restored.` : "The board was restored.");
    }
  };

  const addComment = async (issueId: string, body: string): Promise<Issue> => {
    const issue = issues.find((candidate) => candidate.id === issueId) ?? selectedIssue;
    await executeWorkspaceAction("issue.comment", { identifier: issue?.identifier ?? issueId, body }, { teamId: issue?.teamId, id: issueId });
    const response = await fetch(`/api/v1/issues/${issueId}`, { cache: "no-store" });
    const payload = await response.json() as { data?: Issue; error?: { message?: string } };
    if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? "The issue detail could not be refreshed after commenting.");
    setIssues((current) => current.map((candidate) => candidate.id === issueId ? payload.data! : candidate));
    setSelectedIssue((current) => current?.id === issueId ? payload.data! : current);
    return payload.data;
  };

  const updateIssue = async (issueId: string, patch: { title?: string; description?: string; priority?: Priority; dueDate?: string | null }) => {
    const original = issues.find((issue) => issue.id === issueId) ?? selectedIssue;
    if (!original) return;
    const data = await executeWorkspaceAction("issue.update", { identifier: original.identifier, expectedVersion: original.version ?? 1, patch }, { teamId: original.teamId, id: issueId }) as Issue;
    if (!data?.id) throw new Error("Issue update returned no issue.");
    setIssues((current) => current.map((issue) => issue.id === issueId ? data : issue));
    setSelectedIssue((current) => current?.id === issueId ? data : current);
    announce("Issue updated");
  };

  const bulkUpdateIssues = async (issueIds: string[], patch: { priority?: Priority; dueDate?: string | null }) => {
    const data = await executeWorkspaceAction("issue.bulk-update", { issueIds, patch }) as Issue[];
    if (!Array.isArray(data)) throw new Error("Bulk update returned no issues.");
    const byId = new Map(data.map((issue) => [issue.id, issue]));
    setIssues((current) => current.map((issue) => byId.get(issue.id) ?? issue));
    setSelectedIssue((current) => current && byId.has(current.id) ? byId.get(current.id)! : current);
    announce(`${data.length} issue${data.length === 1 ? "" : "s"} updated`);
  };

  const undoLatestAction = async () => {
    const command = undoCommand;
    if (!command) return;
    setUndoCommand(null);
    try {
      const response = await fetch("/api/v1/actions/undo", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ undoId: command.id }) });
      const body = await response.json() as { data?: Issue; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Undo could not be completed.");
      if (body.data?.id) { setIssues((current) => current.map((issue) => issue.id === body.data!.id ? body.data! : issue)); setSelectedIssue((current) => current?.id === body.data!.id ? body.data! : current); }
      announce("Change undone");
    } catch (error) { announce(error instanceof Error ? error.message : "Undo could not be completed."); }
  };

  const handleAction = async (action: ActionItem) => {
    setSearchOpen(false);
    if (action.available === false) { announce(action.disabledReason ?? "This action is currently unavailable."); return; }
    if (action.id === "issue.create") { setCreateOpen(true); return; }
    if (["issue.update", "issue.comment", "issue.transition"].includes(action.id)) {
      if (!selectedIssue) { announce("Select an issue before using this action."); return; }
      selectIssue(selectedIssue);
      announce(`${action.label} is ready in the issue drawer.`);
      return;
    }
    if (action.id === "kanban.pull-next") {
      const teamId = selectedIssue?.teamId ?? workspaceTeams[0]?.id;
      if (!teamId) { announce("Select a team before pulling work."); return; }
      try {
        const data = await executeWorkspaceAction(action.id, { teamId }, { teamId }) as { issue?: Issue } | null;
        if (!data?.issue) { announce("No eligible replenishment candidate is available."); return; }
        setIssues((current) => current.map((issue) => issue.id === data.issue!.id ? data.issue! : issue));
        setSelectedIssue((current) => current?.id === data.issue!.id ? data.issue! : current);
        announce(`${data.issue.identifier} pulled into commitment.`);
      } catch (error) { announce(error instanceof Error ? error.message : "Pull next failed."); }
      return;
    }
    if (action.id === "demand.triage") { router.push(`/w/${workspace.slug}/demand`); announce("Demand inbox opened for triage."); return; }
    if (["review.create", "policy.activate"].includes(action.id)) { router.push(`/w/${workspace.slug}/flow`); announce("Kanban flow opened for this action."); return; }
    if (action.id === "view.create") { router.push(`/w/${workspace.slug}/issues`); announce("Issues opened so you can save the current view."); return; }
    announce(`${action.label} requires its governed workspace surface.`);
  };

  const title = section === "my-work" ? "My work" : section[0].toUpperCase() + section.slice(1);

  return (
    <div className={`app-shell${sidebarCollapsed ? " collapsed" : ""}`}>
      <Sidebar section={section} teams={workspaceTeams} currentUser={currentUser} workspace={workspace} collapsed={sidebarCollapsed} onToggle={() => setSidebarCollapsed((current) => !current)} onOpenShortcuts={() => setShortcutHelpOpen(true)} />
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumbs"><span>Curve</span><ChevronRight size={12} /><strong>{title}</strong></div>
          <div className="topbar-spacer" />
          <button className="search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search workspace and actions" aria-keyshortcuts="Meta+K Control+K /"><Search size={14} /><span>Search workspace…</span><kbd>⌘K</kbd></button>
          <NotificationsPopover />
          <Button size="sm" onClick={() => setCreateOpen(true)} aria-keyshortcuts="C"><Plus size={14} /> New issue <kbd style={{ background: "transparent", borderColor: "rgba(255,255,255,.3)", color: "white", boxShadow: "none" }}>C</kbd></Button>
        </header>
        <main className="content">
          {section === "issues" && <IssuesView issues={issues} teams={workspaceTeams} states={workflowStates} workspaceId={workspace.id} workspaceSlug={workspace.slug} workspaceTimeZone={workspace.timezone} currentUser={currentUser} announce={announce} onSelect={selectIssue} onBulkUpdate={bulkUpdateIssues} hasMoreIssues={Boolean(issuesNextCursor)} loadingMoreIssues={issuesLoadingMore} onLoadMoreIssues={loadMoreIssues} />}
          {section === "roadmap" && (projectDetail ? <ProjectDetailView detail={projectDetail} workspaceSlug={workspace.slug} currentUser={currentUser} announce={announce} onBack={() => { setProjectDetail(null); router.replace(`/w/${workspace.slug}/roadmap`); }} onSelect={selectIssue} /> : <RoadmapView initiatives={workspaceInitiatives} projects={workspaceProjects} teams={workspaceTeams} onProjectSelect={(id) => router.replace(`/w/${workspace.slug}/roadmap?project=${id}`)} />)}
          {section === "initiatives" && (initiativeDetail ? <InitiativeDetailView detail={initiativeDetail} workspaceSlug={workspace.slug} onBack={() => { setInitiativeDetail(null); router.replace(`/w/${workspace.slug}/initiatives`); }} onSelect={selectIssue} currentUser={currentUser} announce={announce} /> : <InitiativesView initiatives={workspaceInitiatives} currentUser={currentUser} onInitiativeSelect={(id) => router.replace(`/w/${workspace.slug}/initiatives?initiative=${id}`)} onCreate={(initiative) => setWorkspaceInitiatives((current) => [initiative, ...current])} />)}
          {section === "demand" && <PersistedDemandView teams={workspaceTeams} announce={announce} />}
          {section === "settings" && <SettingsView announce={announce} currentUser={currentUser} />}
          {section === "flow" && <KanbanFlowView announce={announce} currentUserId={currentUser.id} />}
          {section === "architecture" && <ArchitectureView announce={announce} />}
          {section === "reports" && <ReportsView announce={announce} />}
          {section === "evidence" && <CustomerEvidenceView announce={announce} />}
          {(section === "dashboard" || section === "my-work") && <DashboardView issues={issues} teams={workspaceTeams} projects={workspaceProjects} states={workflowStates} personal={section === "my-work"} dashboard={dashboard} dashboardRange={dashboardRange} currentUser={currentUser} workspaceSlug={workspace.slug} workspaceTimeZone={workspace.timezone} workspaceTeamCount={workspaceTeams.length} onSelect={selectIssue} router={router} pathname={pathname} />}
          {!navItems.some((item) => item.key === section) && section !== "settings" && <DashboardView issues={issues} teams={workspaceTeams} projects={workspaceProjects} states={workflowStates} personal dashboard={dashboard} dashboardRange={dashboardRange} currentUser={currentUser} workspaceSlug={workspace.slug} workspaceTimeZone={workspace.timezone} workspaceTeamCount={workspaceTeams.length} onSelect={selectIssue} router={router} pathname={pathname} />}
        </main>
      </div>
      {createOpen && <CreateIssueDialog teams={workspaceTeams} workspaceId={workspace.id} onClose={() => setCreateOpen(false)} onCreate={addIssue} />}
      {searchOpen && <SearchDialog issues={issues} teams={workspaceTeams} states={workflowStates} actions={actions} onClose={() => setSearchOpen(false)} onSelect={(issue) => { setSearchOpen(false); selectIssue(issue); }} onAction={(action) => void handleAction(action)} />}
      {shortcutHelpOpen && <ShortcutHelpDialog onClose={() => setShortcutHelpOpen(false)} />}
      {selectedIssue && <IssueDrawer key={selectedIssue.id} issue={selectedIssue} teams={workspaceTeams} workflows={workspaceWorkflows} projects={workspaceProjects} states={workflowStates} currentUser={currentUser} workspaceSlug={workspace.slug} onClose={closeIssue} onStateChange={updateIssueState} onUpdate={updateIssue} onComment={addComment} announce={announce} />}
      {toast && <div className="toast" role="status"><Check size={13} style={{ display: "inline", marginRight: 7 }} />{toast}{undoCommand && <button type="button" aria-label={`Undo ${undoCommand.label}`} onClick={() => void undoLatestAction()} style={{ marginLeft: 12, border: 0, background: "transparent", color: "var(--accent)", fontWeight: 700, cursor: "pointer" }}>Undo</button>}</div>}
    </div>
  );
}

function Sidebar({ section, teams, currentUser, workspace, collapsed, onToggle, onOpenShortcuts }: { section: string; teams: Team[]; currentUser: CurrentUser; workspace: { name: string; slug: string }; collapsed: boolean; onToggle: () => void; onOpenShortcuts: () => void }) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  return (
    <aside className="sidebar" aria-label="Workspace navigation">
      <button className="workspace-switcher" aria-label="Switch workspace" aria-haspopup="menu" aria-expanded={switcherOpen} onClick={() => setSwitcherOpen((current) => !current)}><div className="brand-mark">C</div><div className="workspace-name"><strong>{workspace.name}</strong><span>Product & Engineering</span></div><ChevronDown size={14} color="#777780" /></button>
      {switcherOpen && <div className="workspace-switcher-menu" role="menu"><div className="workspace-switcher-option" role="menuitem" aria-current="true"><div className="brand-mark" style={{ width: 22, height: 22, fontSize: 10 }}>C</div>{workspace.name}</div></div>}
      <nav className="sidebar-nav">
        {navItems.filter((item) => !item.managerOnly || currentUser.role === "manager" || currentUser.role === "admin").map(({ key, label, icon: Icon }) => <Link key={key} href={`/w/${workspace.slug}/${key}`} className={`nav-item ${section === key ? "active" : ""}`}><Icon size={15} /><span>{label}</span></Link>)}
      </nav>
      <div className="sidebar-label">Teams</div>
      <nav className="sidebar-nav">
        {teams.map((team) => <Link href={`/w/${workspace.slug}/issues?team=${team.key}`} className="nav-item" key={team.id}><span className="team-dot" style={{ background: team.color }} /><span>{team.name}</span></Link>)}
      </nav>
      <div className="sidebar-bottom">
        <Link href={`/w/${workspace.slug}/settings`} className={`nav-item ${section === "settings" ? "active" : ""}`}><Settings size={15} /><span>Settings</span></Link>
        <button className="nav-item" style={{ border: 0, width: "100%", background: "transparent" }} onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>{collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}<span>{collapsed ? "Expand" : "Collapse"}</span></button>
        <button className="nav-item" style={{ border: 0, width: "100%", background: "transparent" }} onClick={onOpenShortcuts} aria-keyshortcuts="Shift+/"><Command size={15} /><span>Keyboard shortcuts</span><kbd>?</kbd></button>
        <div className="sidebar-profile"><span className="avatar" style={{ margin: 0, background: currentUser.color }}>{currentUser.initials}</span><div className="profile-text"><strong>{currentUser.name}</strong><span>Authenticated workspace member</span></div><MoreHorizontal size={14} color="#777780" /></div>
      </div>
    </aside>
  );
}

function ShortcutHelpDialog({ onClose }: { onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocus<HTMLElement>(closeButton);
  const shortcuts = [
    { keys: "C", action: "Create a new issue" },
    { keys: "⌘K or Ctrl+K", action: "Search workspace and actions" },
    { keys: "/", action: "Search workspace and actions" },
    { keys: "G then I", action: "Open Issues" },
    { keys: "G then R", action: "Open Roadmap" },
    { keys: "?", action: "Show keyboard shortcuts" },
    { keys: "Esc", action: "Close the current dialog or drawer" },
  ];
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="keyboard-shortcuts-title"><header className="modal-header"><Command size={16} /><h2 id="keyboard-shortcuts-title">Keyboard shortcuts</h2><button ref={closeButton} type="button" className="icon-button" onClick={onClose} aria-label="Close keyboard shortcuts"><X size={16} /></button></header><div className="modal-body"><p className="property-hint">Workspace commands are inactive while you are typing in a field or editable area.</p><dl style={{ display: "grid", gridTemplateColumns: "minmax(130px, auto) 1fr", gap: "10px 16px", margin: "16px 0 0" }}>{shortcuts.map((shortcut) => <div style={{ display: "contents" }} key={shortcut.keys}><dt><kbd>{shortcut.keys}</kbd></dt><dd style={{ margin: 0 }}>{shortcut.action}</dd></div>)}</dl></div><footer className="modal-footer"><Button variant="secondary" type="button" onClick={onClose}>Close</Button></footer></section></div>;
}

function PageHeader({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description: string; children?: React.ReactNode }) {
  return <div className="page-header"><div className="page-heading">{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1><p>{description}</p></div>{children && <div className="header-actions">{children}</div>}</div>;
}

const DASHBOARD_RANGES = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
] as const;

function DashboardView({ issues, teams, projects, states, personal, dashboard, dashboardRange, currentUser, workspaceSlug, workspaceTimeZone, workspaceTeamCount, onSelect, router, pathname }: { issues: Issue[]; teams: Team[]; projects: Project[]; states: WorkflowState[]; personal: boolean; dashboard: DashboardData | null; dashboardRange: number; currentUser: Person; workspaceSlug: string; workspaceTimeZone: string; workspaceTeamCount: number; onSelect: (issue: Issue) => void; router: ReturnType<typeof useRouter>; pathname: string }) {
  const mine = issues.filter((issue) => issue.assignees.some((person) => person.id === currentUser.id));
  const open = issues.filter((issue) => stateFor(issue.stateId, states).category !== "completed");
  const blocked = issues.filter((issue) => issue.blockedReason);
  const completed = issues.filter((issue) => stateFor(issue.stateId, states).category === "completed");
  const overdue = issues.filter((issue) => isDateOnlyBefore(issue.dueDate, new Date(), workspaceTimeZone) && stateFor(issue.stateId, states).category !== "completed");
  const params = useSearchParams();
  const daily = dashboard?.flow.daily ?? [];
  const maxDeliveries = Math.max(1, ...daily.map((day) => day.deliveries));
  const activeRange = DASHBOARD_RANGES.find((range) => range.value === dashboardRange) ?? DASHBOARD_RANGES[1];
  const setRange = (value: number) => {
    const next = new URLSearchParams(params.toString());
    if (value === 30) {
      next.delete("range");
    } else {
      next.set("range", String(value));
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  return (
    <div className="page">
      <PageHeader eyebrow={personal ? "Today" : "Delivery overview"} title={personal ? `Good morning, ${currentUser.name.split(" ")[0]}` : "Workspace dashboard"} description={personal ? "Here’s the work that needs your attention today." : "Live delivery health across six product and engineering teams."}>
        <div className="range-menu" role="group" aria-label="Dashboard range">
          {DASHBOARD_RANGES.map((range) => (
            <button
              key={range.value}
              type="button"
              className={`range-option ${range.value === dashboardRange ? "active" : ""}`}
              aria-pressed={range.value === dashboardRange}
              onClick={() => void setRange(range.value)}
            >
              {range.label}
            </button>
          ))}
        </div>
      </PageHeader>
      <div className="metric-grid">
        <Metric icon={personal ? User : CircleDot} label={personal ? "Assigned to me" : "Open work"} value={personal ? mine.length : open.length} foot="Live workspace query" onClick={() => router.push(personal ? dashboardQuickFilterUrl(workspaceSlug, "assignee") : `/w/${workspaceSlug}/issues`)} />
        <Metric icon={Activity} label="Completed in loaded window" value={dashboard?.completedCount ?? completed.length} foot={dashboard ? "Authoritative workspace query" : "Loading workspace query"} positive />
        <Metric icon={AlertTriangle} label="Blocked" value={dashboard?.blockedCount ?? blocked.length} foot={(dashboard?.blockedCount ?? blocked.length) ? "Needs attention" : "No blockers"} onClick={() => router.push(dashboardQuickFilterUrl(workspaceSlug, "blocked"))} />
        <Metric icon={CalendarDays} label="Overdue" value={overdue.length} foot={`Across ${workspaceTeamCount} team${workspaceTeamCount === 1 ? "" : "s"}`} onClick={() => router.push(dashboardQuickFilterUrl(workspaceSlug, "overdue"))} />
      </div>
      <div className="dashboard-grid">
        <section className="panel"><div className="panel-header"><h2>Issue throughput</h2><span>{dashboard ? `Completed · ${activeRange.label.toLowerCase()} · ${dashboard.flow.throughput}` : "Loading persisted history"}</span></div>{daily.length ? <><div className="chart-area" aria-label={`${activeRange.label.toLowerCase()} throughput bar chart`}>{daily.map((day) => <span className="chart-bar" title={`${day.date}: ${day.deliveries} deliveries`} style={{ height: `${Math.max(4, day.deliveries / maxDeliveries * 100)}%` }} key={day.date} />)}</div><div className="chart-labels"><span>{daily[0]?.date}</span><span>{daily[Math.floor(daily.length / 3)]?.date}</span><span>{daily[Math.floor(daily.length * 2 / 3)]?.date}</span><span>{daily[daily.length - 1]?.date}</span></div></> : <div className="empty-chart">No persisted daily delivery history is available yet for {activeRange.label.toLowerCase()}.</div>}</section>
        <section className="panel"><div className="panel-header"><h2>Open work by priority</h2><span>{open.length} issues</span></div><div className="priority-list">{(["urgent", "high", "medium", "low", "none"] as Priority[]).map((priority, index) => { const count = open.filter((issue) => issue.priority === priority).length; const colors = ["#ef4444", "#f59e0b", "#6366f1", "#60a5fa", "#b6b7bf"]; return <div className="priority-row" key={priority}><PriorityIcon priority={priority} withLabel /><div className="priority-track"><span style={{ width: `${Math.max(8, count / Math.max(open.length, 1) * 100)}%`, background: colors[index] }} /></div><strong>{count}</strong></div>; })}</div></section>
        <section className="panel project-list"><div className="panel-header"><h2>Project health</h2><span>5 active projects</span></div>{projects.slice(0, 5).map((project) => <Link href={`/w/${workspaceSlug}/roadmap?project=${project.id}`} className="project-row" key={project.id} aria-label={`Open ${project.name} project`}><div className="project-name"><strong>{project.name}</strong><span>{teams.find((team) => team.id === project.teamId)?.name}</span></div><HealthBadge health={project.health} /><div className="progress-cell"><ProgressBar value={project.progress} /><span>{project.progress}%</span></div><AvatarStack people={[project.owner]} /><span className="date-cell">{formatDate(project.targetDate)}</span></Link>)}</section>
      </div>
      {personal && <section className="panel" style={{ marginTop: 16 }}><div className="panel-header"><h2>My active issues</h2><span>{mine.length} assigned</span></div>{mine.slice(0, 5).map((issue) => <IssueListRow issue={issue} states={states} workspaceTimeZone={workspaceTimeZone} onSelect={onSelect} key={issue.id} />)}</section>}
    </div>
  );
}

function Metric({ icon: Icon, label, value, foot, positive, onClick }: { icon: typeof Activity; label: string; value: string | number; foot: string; positive?: boolean; onClick?: () => void }) {
  return <button className="metric-card" style={{ textAlign: "left" }} onClick={onClick} aria-label={onClick ? `${label}: ${value}` : undefined}><div className="metric-label"><Icon size={14} aria-hidden="true" />{label}</div><div className="metric-value">{value}</div><div className={`metric-foot ${positive ? "positive" : ""}`}>{foot}</div></button>;
}

function IssuesView({ issues, teams, states, workspaceId, workspaceSlug, workspaceTimeZone, currentUser, announce, onSelect, onBulkUpdate, hasMoreIssues, loadingMoreIssues, onLoadMoreIssues }: { issues: Issue[]; teams: Team[]; states: WorkflowState[]; workspaceId: string; workspaceSlug: string; workspaceTimeZone: string; currentUser: CurrentUser; announce: (message: string) => void; onSelect: (issue: Issue) => void; onBulkUpdate: (issueIds: string[], patch: { priority?: Priority; dueDate?: string | null }) => Promise<void>; hasMoreIssues: boolean; loadingMoreIssues: boolean; onLoadMoreIssues: () => Promise<void> }) {
  const router = useRouter(); const params = useSearchParams();
  const [bulkPriority, setBulkPriority] = useState<Priority>("medium");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ issue: Issue; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const contextTriggerRef = useRef<HTMLElement | null>(null);
  const query = params.get("q") ?? ""; const teamFilter = params.get("team");
  const filter = useMemo<FilterAst | null>(() => { const value = params.get("filter"); if (!value) return null; try { return parseFilterAst(value); } catch { return null; } }, [params]);
  const quickFilter = useMemo<QuickFilterParams>(() => readQuickFilterParams(params), [params]);
  const view: "list" | "board" = params.get("layout") === "board" || filter?.layout === "board" ? "board" : "list";
  const group = params.get("group") ?? filter?.group ?? "team";
  const density = filter?.density ?? "comfortable";
  const visibleFields = normalizeVisibleIssueFields(filter?.visibleFields?.length ? filter.visibleFields : ["status", "label", "priority", "assignees", "dueDate"]);
  const selectedIds = useMemo(() => new Set(parseIssueSelection(params.get("selection"))), [params]);
  const filtered = issues.filter((issue) => (!teamFilter || issue.teamId === teamFilter || teams.find((team) => team.id === issue.teamId)?.key === teamFilter) && (!filter || issueMatchesFilter(issue as unknown as Record<string, unknown>, filter)) && (!hasQuickFilter(quickFilter) || issueMatchesQuickFilter(issue, states, quickFilter, currentUser.id, new Date(), workspaceTimeZone)) && `${issue.identifier} ${issue.title}`.toLowerCase().includes(query.toLowerCase()));
  const ordered = useMemo(() => sortIssues(filtered, filter?.sort ?? []), [filter?.sort, filtered]);
  const visibleIds = useMemo(() => new Set(ordered.map((issue) => issue.id)), [ordered]);
  const selectedVisibleCount = ordered.filter((issue) => selectedIds.has(issue.id)).length;
  const replaceSelection = (ids: Iterable<string>) => { const next = withIssueSelection(params, ids); router.replace(`/w/${workspaceSlug}/issues${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false }); };
  const toggleSelected = (issueId: string) => { const next = new Set(selectedIds); if (next.has(issueId)) next.delete(issueId); else next.add(issueId); replaceSelection(next); };
  const toggleAllVisible = () => { const next = new Set(selectedIds); if (selectedVisibleCount === ordered.length && ordered.length > 0) ordered.forEach((issue) => next.delete(issue.id)); else ordered.forEach((issue) => next.add(issue.id)); replaceSelection(next); };
  const applyBulkUpdate = async () => { const ids = [...selectedIds].filter((id) => visibleIds.has(id)); if (!ids.length) return; setBulkBusy(true); try { await onBulkUpdate(ids, { priority: bulkPriority }); replaceSelection([]); } catch (error) { announce(error instanceof Error ? error.message : "Bulk update failed."); } finally { setBulkBusy(false); } };
  const closeContextMenu = () => { setContextMenu(null); requestAnimationFrame(() => contextTriggerRef.current?.focus()); };
  const openContextMenu = (event: React.MouseEvent, issue: Issue) => { event.preventDefault(); contextTriggerRef.current = event.currentTarget as HTMLElement; setContextMenu({ issue, x: Math.min(event.clientX, window.innerWidth - 220), y: Math.min(event.clientY, window.innerHeight - 220) }); };
  const runContextAction = async (action: "open" | "select" | "priority") => { const item = contextMenu?.issue; closeContextMenu(); if (!item) return; if (action === "open") { onSelect(item); return; } if (action === "select") { toggleSelected(item.id); return; } setBulkBusy(true); try { await onBulkUpdate([item.id], { priority: bulkPriority }); } catch (error) { announce(error instanceof Error ? error.message : "Priority update failed."); } finally { setBulkBusy(false); } };
  useEffect(() => { if (!contextMenu) return; contextMenuRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus(); const close = () => closeContextMenu(); window.addEventListener("click", close); return () => window.removeEventListener("click", close); }, [contextMenu]);
  const updateQuery = (value: string) => { const next = new URLSearchParams(params.toString()); if (value.trim()) next.set("q", value); else next.delete("q"); router.replace(`/w/${workspaceSlug}/issues${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false }); };
  const updateLayout = (value: "list" | "board") => { const next = new URLSearchParams(params.toString()); if (value === "list") next.delete("layout"); else next.set("layout", value); if (filter) next.set("filter", serializeFilterAst({ ...filter, layout: value })); router.replace(`/w/${workspaceSlug}/issues?${next.toString()}`, { scroll: false }); };
  const clearQuickFilterParam = (key: typeof QUICK_FILTER_PARAM_KEYS[number]) => { const next = new URLSearchParams(params.toString()); next.delete(key); router.replace(`/w/${workspaceSlug}/issues${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false }); };
  const quickFilterChips = ([{ key: "assignee", label: quickFilter.assignee === "me" ? "Assigned to me" : "Assignee filter" }, { key: "blocked", label: "Blocked" }, { key: "overdue", label: "Overdue" }] as Array<{ key: typeof QUICK_FILTER_PARAM_KEYS[number]; label: string }>).filter((chip) => Boolean(quickFilter[chip.key]));
  return (
    <div className="page page-wide">
      <PageHeader title="Issues" description="Plan, track, and move work forward across every team.">
        <div className="segmented"><button className={view === "list" ? "active" : ""} onClick={() => updateLayout("list")}><List size={13} style={{ display: "inline", marginRight: 5 }} />List</button><button className={view === "board" ? "active" : ""} onClick={() => updateLayout("board")}><LayoutGrid size={13} style={{ display: "inline", marginRight: 5 }} />Board</button></div>
      </PageHeader>
      <IssueViewControls key={params.get("filter") ?? "no-filter"} workspaceId={workspaceId} teams={teams} states={states} announce={announce} />
      {params.get("view") && (currentUser.role === "manager" || currentUser.role === "admin") && <CustomerInsightPanel workspaceSlug={workspaceSlug} targetType="saved_view" targetId={params.get("view")!} title="Saved-view customer context" announce={announce} />}
      <div className="toolbar"><span className="toolbar-divider" /><div style={{ position: "relative" }}><Search size={13} style={{ position: "absolute", left: 9, top: 8, color: "var(--faint)" }} /><input aria-label="Search issues" value={query} onChange={(event) => updateQuery(event.target.value)} className="field" placeholder="Search issues…" style={{ height: 30, width: 190, padding: "0 8px 0 28px", fontSize: 11 }} /></div>{teamFilter && <button className="filter-chip" onClick={() => { const next = new URLSearchParams(params.toString()); next.delete("team"); router.replace(`/w/${workspaceSlug}/issues${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false }); }}>Team filter <X size={11} /></button>}{quickFilterChips.map((chip) => <button key={chip.key} className="filter-chip" onClick={() => clearQuickFilterParam(chip.key)} aria-label={`Remove ${chip.label} filter`}>{chip.label} <X size={11} /></button>)}<span className="toolbar-count">{ordered.length} issues</span></div>
      {selectedVisibleCount > 0 && <div className="toolbar" role="toolbar" aria-label="Bulk issue actions"><strong>{selectedVisibleCount} selected</strong><label className="property-hint" htmlFor="bulk-priority">Priority</label><select id="bulk-priority" className="field" value={bulkPriority} onChange={(event) => setBulkPriority(event.target.value as Priority)} style={{ height: 30, width: 120 }}><option value="urgent">Urgent</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="none">No priority</option></select><Button size="sm" onClick={() => void applyBulkUpdate()} disabled={bulkBusy}>{bulkBusy ? "Updating…" : "Update priority"}</Button><Button variant="ghost" size="sm" onClick={() => replaceSelection([])} disabled={bulkBusy}>Clear</Button></div>}
      {view === "list" ? <IssueList issues={ordered} teams={teams} states={states} workspaceTimeZone={workspaceTimeZone} group={group} density={density} visibleFields={visibleFields} onSelect={onSelect} selectedIds={selectedIds} onToggle={toggleSelected} allSelected={selectedVisibleCount === ordered.length && ordered.length > 0} onToggleAll={toggleAllVisible} onContextMenu={openContextMenu} /> : <IssueBoard issues={ordered} states={states} density={density} onSelect={onSelect} selectedIds={selectedIds} onToggle={toggleSelected} onContextMenu={openContextMenu} />}
      {hasMoreIssues && <div className="load-more"><Button variant="secondary" size="sm" onClick={() => void onLoadMoreIssues()} disabled={loadingMoreIssues}>{loadingMoreIssues ? "Loading more issues…" : "Load more issues"}</Button></div>}
      {contextMenu && <div ref={contextMenuRef} className="context-menu" role="menu" aria-label={`Actions for ${contextMenu.issue.identifier}`} style={{ position: "fixed", left: contextMenu.x, top: contextMenu.y, zIndex: 30 }} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeContextMenu(); return; } const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]; const index = items.indexOf(document.activeElement as HTMLButtonElement); const target = menuTargetIndex(event.key, index < 0 ? 0 : index, items.length); if (target !== null) { event.preventDefault(); items[target]?.focus(); } }}><strong className="context-menu-label">{contextMenu.issue.identifier}</strong><button role="menuitem" onClick={() => void runContextAction("open")}>Open issue</button><button role="menuitem" onClick={() => void runContextAction("select")}>{selectedIds.has(contextMenu.issue.id) ? "Unselect issue" : "Select issue"}</button><button role="menuitem" disabled={bulkBusy} onClick={() => void runContextAction("priority")}>Set priority to {bulkPriority}</button></div>}
    </div>
  );
}

function IssueList({ issues, teams, states, workspaceTimeZone, group, density, visibleFields, onSelect, selectedIds, onToggle, allSelected, onToggleAll, onContextMenu }: { issues: Issue[]; teams: Team[]; states: WorkflowState[]; workspaceTimeZone: string; group: string; density: FilterAst["density"]; visibleFields: string[]; onSelect: (issue: Issue) => void; selectedIds: Set<string>; onToggle: (issueId: string) => void; allSelected: boolean; onToggleAll: () => void; onContextMenu: (event: React.MouseEvent, issue: Issue) => void }) {
  const groups = group === "status" ? states.map((state) => ({ id: state.id, name: state.name, color: state.color, issues: issues.filter((issue) => issue.stateId === state.id) })) : teams.map((team) => ({ id: team.id, name: team.name, color: team.color, issues: issues.filter((issue) => issue.teamId === team.id) }));
  return <div className={`issue-table density-${density}`}><div className="issue-group-header"><input type="checkbox" aria-label="Select all visible issues" checked={allSelected} onChange={onToggleAll} /><span>Select visible issues</span><span>{issues.length}</span></div>{groups.filter((candidate) => candidate.issues.length).map(({ id, name, color, issues: groupIssues }) => <div key={id}><div className="issue-group-header"><ChevronDown size={13} /><span className="team-dot" style={{ background: color }} />{name}<span>{groupIssues.length}</span></div>{groupIssues.map((issue) => <IssueListRow issue={issue} states={states} workspaceTimeZone={workspaceTimeZone} visibleFields={visibleFields} onSelect={onSelect} key={issue.id} selected={selectedIds.has(issue.id)} onToggle={() => onToggle(issue.id)} onContextMenu={(event) => onContextMenu(event, issue)} />)}</div>)}</div>;
}

function IssueListRow({ issue, states, workspaceTimeZone = "UTC", visibleFields = ["status", "label", "priority", "assignees", "dueDate"], onSelect, selected = false, onToggle, onContextMenu }: { issue: Issue; states: WorkflowState[]; workspaceTimeZone?: string; visibleFields?: string[]; onSelect: (issue: Issue) => void; selected?: boolean; onToggle?: () => void; onContextMenu?: (event: React.MouseEvent) => void }) {
  const state = stateFor(issue.stateId, states);
  const overdue = isDateOnlyBefore(issue.dueDate, new Date(), workspaceTimeZone) && state.category !== "completed";
  return <div className={`issue-row${selected ? " selected" : ""}${onToggle ? " has-checkbox" : ""}`} onClick={() => onSelect(issue)} onContextMenu={onContextMenu}>{onToggle && <input type="checkbox" aria-label={`Select ${issue.identifier}`} checked={selected} onChange={(event) => { event.stopPropagation(); onToggle(); }} onClick={(event) => event.stopPropagation()} />}<WorkflowStateBadge state={state} compact /><span className="issue-id">{issue.identifier}</span><button type="button" className="issue-title issue-title-button" onClick={(event) => { event.stopPropagation(); onSelect(issue); }} onContextMenu={onContextMenu} onKeyDown={(event) => { if (event.key === "F10" && event.shiftKey) { event.preventDefault(); onContextMenu?.(event as unknown as React.MouseEvent); } }} aria-label={`Open ${issue.identifier}: ${issue.title}`}>{issue.title}</button>{visibleFields.includes("status") && <WorkflowStateBadge state={state} />}{visibleFields.includes("label") && (issue.labels[0] ? <span className="label"><span className="label-dot" style={{ background: issue.labels[0].color }} />{issue.labels[0].name}</span> : <span />)}{visibleFields.includes("priority") && <PriorityIcon priority={issue.priority} />}{visibleFields.includes("assignees") && <AvatarStack people={issue.assignees} />}{visibleFields.includes("dueDate") && <span className={`date-cell ${overdue ? "date-overdue" : ""}`}>{issue.dueDate ? formatDate(issue.dueDate) : "—"}</span>}</div>;
}

function IssueBoard({ issues, states, density, onSelect, selectedIds, onToggle, onContextMenu }: { issues: Issue[]; states: WorkflowState[]; density: FilterAst["density"]; onSelect: (issue: Issue) => void; selectedIds: Set<string>; onToggle: (issueId: string) => void; onContextMenu: (event: React.MouseEvent, issue: Issue) => void }) {
  const visibleBoardStates = states.filter((state) => !["completed", "cancelled"].includes(state.category));
  return <div className={`issue-table density-${density}`} style={{ padding: 13, borderRadius: "0 0 10px 10px", background: "#f4f4f7" }}><div className="board-scroll"><div className="board">{visibleBoardStates.map((state) => { const columnIssues = issues.filter((issue) => issue.stateId === state.id); return <div className="board-column" key={state.id}><div className="board-column-header"><WorkflowStateBadge state={state} compact />{state.name}<span className="count">{columnIssues.length}</span><MoreHorizontal size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} /></div><div className="board-cards">{columnIssues.map((issue) => <div className={`issue-card${selectedIds.has(issue.id) ? " selected" : ""}`} role="button" tabIndex={0} style={{ textAlign: "left" }} onClick={() => onSelect(issue)} onContextMenu={(event) => onContextMenu(event, issue)} onKeyDown={(event) => { if (event.key === "Enter") onSelect(issue); if (event.key === "F10" && event.shiftKey) { event.preventDefault(); onContextMenu(event as unknown as React.MouseEvent, issue); } }} key={issue.id}><div className="issue-card-top"><span><input type="checkbox" aria-label={`Select ${issue.identifier}`} checked={selectedIds.has(issue.id)} onChange={(event) => { event.stopPropagation(); onToggle(issue.id); }} onClick={(event) => event.stopPropagation()} /> {issue.identifier}</span><PriorityIcon priority={issue.priority} /></div><h3>{issue.title}</h3><div className="issue-card-bottom">{issue.labels[0] && <span className="label"><span className="label-dot" style={{ background: issue.labels[0].color }} />{issue.labels[0].name}</span>}<AvatarStack people={issue.assignees} /></div></div>)}</div></div>; })}</div></div></div>;
}

function RoadmapView({ initiatives, projects, teams, onProjectSelect }: { initiatives: Initiative[]; projects: Project[]; teams: Team[]; onProjectSelect: (id: string) => void }) {
  const palette = ["#4f46b8", "#075985", "#7e22ce"];
  return <div className="page page-wide"><PageHeader eyebrow="Q3 · 2026" title="Roadmap" description="See how initiatives and projects connect across the quarter."><Button variant="secondary" size="sm"><Filter size={13} /> Active initiatives</Button><div className="segmented"><button>Month</button><button className="active">Quarter</button><button>Year</button></div></PageHeader><div className="roadmap"><div className="roadmap-head"><div>Initiative / project</div>{["Jul 6", "Jul 20", "Aug 3", "Aug 17", "Aug 31", "Sep 14"].map((date) => <div key={date}>{date}</div>)}</div>{initiatives.map((initiative, index) => <div key={initiative.id}><div className="roadmap-row"><div className="roadmap-name"><AvatarStack people={[initiative.owner]} /><div><strong>{initiative.name}</strong><span>{initiative.progress}% complete · {initiative.projectIds.length} projects</span></div></div><div className="roadmap-timeline"><div className="roadmap-bar" style={{ left: `${4 + index * 7}%`, width: `${49 + index * 6}%`, background: palette[index] }}><strong>{initiative.name}</strong><span>{formatDate(initiative.startDate)} – {formatDate(initiative.targetDate)}</span></div></div></div>{projects.filter((project) => project.initiativeId === initiative.id).map((project, projectIndex) => <button className="roadmap-row" style={{ minHeight: 55, width: "100%", border: 0, textAlign: "left", cursor: "pointer" }} key={project.id} onClick={() => onProjectSelect(project.id)} aria-label={`Open ${project.name} project detail`}><span className="roadmap-name" style={{ paddingLeft: 48 }}><span><strong>{project.name}</strong><span>{teams.find((team) => team.id === project.teamId)?.name} · {project.progress}%</span></span></span><span className="roadmap-timeline"><span className="roadmap-bar" style={{ top: 11, height: 32, left: `${10 + index * 7 + projectIndex * 6}%`, width: `${25 + project.progress / 5}%`, background: palette[index] }}><strong>{project.name}</strong></span></span></button>)}</div>)}</div></div>;
}

function InitiativesView({ initiatives, currentUser, onInitiativeSelect, onCreate }: { initiatives: Initiative[]; currentUser: CurrentUser; onInitiativeSelect: (id: string) => void; onCreate: (initiative: Initiative) => void }) {
  const [createOpen, setCreateOpen] = useState(false);
  const canCreate = currentUser.role === "admin";
  return <div className="page"><PageHeader title="Initiatives" description="Connect projects to the strategic outcomes your teams are driving."><Button size="sm" onClick={() => setCreateOpen(true)} disabled={!canCreate}><Plus size={14} /> New initiative</Button></PageHeader><div className="initiative-grid">{initiatives.map((initiative, index) => <button className="initiative-card" style={{ border: 0, textAlign: "left", cursor: "pointer" }} key={initiative.id} onClick={() => onInitiativeSelect(initiative.id)} aria-label={`Open ${initiative.name} initiative detail`}><div style={{ display: "flex", alignItems: "center" }}><span className="label" style={{ color: "#16845b", background: "#edfbf5", borderColor: "#d6f3e6" }}><span className="label-dot" style={{ background: "#22b573" }} />{initiative.state}</span><MoreHorizontal size={14} style={{ marginLeft: "auto", color: "var(--faint)" }} /></div><h2>{initiative.name}</h2><p>{initiative.summary}</p><div className="initiative-meta"><AvatarStack people={[initiative.owner]} /><div className="progress-cell"><ProgressBar value={initiative.progress} color={["#5c5ce2", "#8b5cf6", "#ec4899"][index]} /><span>{initiative.progress}%</span></div><span className="date-cell">{formatDate(initiative.targetDate)}</span></div></button>)}</div>{createOpen && <CreateInitiativeDialog onClose={() => setCreateOpen(false)} onCreate={(initiative) => { onCreate(initiative); setCreateOpen(false); }} />}</div>;
}

function CreateInitiativeDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (initiative: Initiative) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [state, setState] = useState("planned");
  const [targetDate, setTargetDate] = useState("");
  const [progress, setProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const submit = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const response = await fetch("/api/v1/initiatives", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ name: trimmed, description: description.trim(), state, targetDate: targetDate || undefined, progressMode: "manual", manualProgress: progress }) });
      const result = await response.json() as { data?: Initiative; error?: { message?: string } };
      if (!response.ok || !result.data) throw new Error(result.error?.message ?? "Initiative could not be created.");
      onCreate(result.data);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Initiative creation failed.");
    } finally { setSaving(false); }
  };
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal" role="dialog" aria-modal="true" aria-labelledby="initiative-create-title" onSubmit={(event) => { event.preventDefault(); void submit(); }}><div className="modal-header"><div className="brand-mark" style={{ width: 26, height: 26, fontSize: 11 }}>C</div><h2 id="initiative-create-title">Create a new initiative</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={16} /></button></div><div className="modal-body"><label className="property-label" htmlFor="initiative-name">Name</label><input ref={input} id="initiative-name" className="field" value={name} onChange={(event) => setName(event.target.value)} required /><label className="property-label" htmlFor="initiative-description">Description</label><textarea id="initiative-description" className="field description-field" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} /><div className="form-row"><label>State<select className="field" value={state} onChange={(event) => setState(event.target.value)}><option value="planned">Planned</option><option value="active">Active</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label><label>Target date<input className="field" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} /></label><label>Progress %<input className="field" type="number" min="0" max="100" value={progress} onChange={(event) => setProgress(Number(event.target.value))} /></label></div></div><div className="modal-footer"><Button variant="secondary" type="button" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving || !name.trim()}>{saving ? "Creating…" : "Create initiative"}</Button></div></form></div>;
}

function ProjectDetailView({ detail, workspaceSlug, currentUser, announce, onBack, onSelect }: { detail: ProjectDetailData; workspaceSlug: string; currentUser: CurrentUser; announce: (message: string) => void; onBack: () => void; onSelect: (issue: Issue) => void }) {
  const [updates, setUpdates] = useState(detail.updates ?? []);
  const [updateStatus, setUpdateStatus] = useState(detail.updateStaleness);
  const rollup = detail.rollup;
  const progressFoot = rollup.progressSource === "manual"
    ? "Manual progress · issue evidence remains visible"
    : `${rollup.completedIssues} of ${rollup.totalIssues} issues completed`;
  const statusFoot = updateStatus.reasons.length
    ? updateStatus.reasons.map((reason) => reason === "source_changed" ? "source evidence changed" : reason === "elapsed" ? "cadence elapsed" : "no update published").join(" · ")
    : updateStatus.ageSeconds === null ? "No update age available" : `Published ${formatElapsed(updateStatus.ageSeconds)} ago`;
  const canPublish = currentUser.role === "admin" || currentUser.role === "manager";
  return (
    <div className="page page-wide">
      <PageHeader eyebrow="Project detail" title={detail.name} description={detail.description ?? detail.summary ?? "Canonical project delivery context."}>
        <Button variant="secondary" size="sm" onClick={onBack}><ChevronRight size={13} style={{ transform: "rotate(180deg)" }} /> Back to roadmap</Button>
      </PageHeader>
      <div className="metric-grid">
        <Metric icon={Activity} label="Progress" value={`${rollup.progress}%`} foot={progressFoot} />
        <Metric icon={CircleDot} label="Issue evidence" value={rollup.totalIssues} foot={`${rollup.blockedIssues} blocked · open drill-through`} onClick={() => window.location.assign(`/w/${workspaceSlug}/issues?project=${detail.id}`)} />
        <Metric icon={AlertTriangle} label="Update status" value={formatLabel(updateStatus.status)} foot={statusFoot} />
        <Metric icon={CalendarDays} label="Target date" value={detail.targetDate ? formatDate(detail.targetDate) : "—"} foot="Project target" />
      </div>
      <section className="panel">
        <div className="panel-header"><h2>Canonical issue evidence</h2><span>{rollup.datasetVersion.slice(0, 10)}</span></div>
        {detail.issues.length
          ? <div className="issue-table">{detail.issues.map((issue) => <button className="issue-row" style={{ width: "100%", border: 0, textAlign: "left", cursor: "pointer" }} key={issue.id} onClick={() => onSelect(issue)}><span className="issue-id">{issue.identifier}</span><span className="issue-title">{issue.title}</span><PriorityIcon priority={issue.priority} /><span className="date-cell">{rollup.blockedIssueIds.includes(issue.id) ? "Blocked" : issue.dueDate ? formatDate(issue.dueDate) : "—"}</span></button>)}</div>
          : <div className="empty-settings">No issues are linked to this project yet.</div>}
      </section>
      {canPublish && <CustomerInsightPanel workspaceSlug={workspaceSlug} targetType="project" targetId={detail.id} title="Project customer context" announce={announce} />}
      {canPublish && <ProjectUpdateComposer
        projectId={detail.id}
        initialHealth={detail.health}
        announce={announce}
        onCreated={(update) => {
          setUpdates((current) => [update, ...current]);
          setUpdateStatus((current) => ({
            ...current,
            status: "fresh",
            reasons: [],
            ageSeconds: 0,
            latestUpdateId: update.id,
            snapshotDatasetVersion: update.sourceSnapshot?.datasetVersion ?? current.currentDatasetVersion,
            currentDatasetVersion: update.sourceSnapshot?.datasetVersion ?? current.currentDatasetVersion,
          }));
        }}
      />}
      <div className="dashboard-grid">
        <DetailList title="Milestones" items={(detail.milestones ?? []).map((item) => `${item.name ?? item.title ?? "Milestone"} · ${item.status ?? "planned"}`)} />
        <DetailList title="Risks" items={(detail.risks ?? []).map((item) => `${item.title ?? "Risk"}${item.status ? ` · ${item.status}` : ""}`)} />
        <DetailList title="Recent updates" items={updates.map((item) => `${item.changeSummary ?? "Update"} · ${item.health ?? "unknown"}${item.sourceSnapshot?.datasetVersion ? ` · evidence ${item.sourceSnapshot.datasetVersion.slice(0, 10)}` : ""}`)} />
      </div>
    </div>
  );
}

function formatLabel(value?: string) {
  if (!value) return "Planned";
  return value.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatElapsed(seconds: number) {
  if (seconds < 60) return "less than a minute";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

function InitiativeDetailView({ detail, workspaceSlug, onBack, onSelect, currentUser, announce }: { detail: InitiativeDetailData; workspaceSlug: string; onBack: () => void; onSelect: (issue: Issue) => void; currentUser: CurrentUser; announce: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editName, setEditName] = useState(detail.name);
  const [editDescription, setEditDescription] = useState(detail.description ?? "");
  const [editState, setEditState] = useState(detail.state);
  const [editTargetDate, setEditTargetDate] = useState(detail.targetDate ?? "");
  const [editProgressMode, setEditProgressMode] = useState<"manual" | "automatic">(detail.progressMode);
  const [editProgress, setEditProgress] = useState(detail.progress ?? 0);
  const canEdit = currentUser.role === "admin";
  const save = async () => {
    const name = editName.trim(); if (!name) { announce("Initiative name is required."); return; }
    setSaving(true);
    try {
      const response = await fetch(`/api/v1/initiatives/${detail.id}`, { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ version: detail.version ?? 1, name, description: editDescription.trim(), state: editState, targetDate: editTargetDate || null, progressMode: editProgressMode, manualProgress: editProgressMode === "manual" ? editProgress : null }) });
      const result = await response.json() as { data?: InitiativeDetailData; error?: { message?: string } };
      if (!response.ok || !result.data) throw new Error(result.error?.message ?? "Initiative could not be updated.");
      Object.assign(detail, result.data);
      setEditing(false);
      announce("Initiative updated");
    } catch (error) {
      announce(error instanceof Error ? error.message : "Initiative update failed.");
    } finally { setSaving(false); }
  };
  return (
    <div className="page page-wide">
      <PageHeader eyebrow="Initiative detail" title={detail.name} description={detail.description ?? detail.summary ?? "Canonical initiative rollup."}>
        <Button variant="secondary" size="sm" onClick={onBack}><ChevronRight size={13} style={{ transform: "rotate(180deg)" }} /> Back to initiatives</Button>
        {canEdit && <Button variant="ghost" size="sm" onClick={() => setEditing((current) => !current)}>{editing ? "Cancel" : "Edit"}</Button>}
      </PageHeader>
      {editing ? (
        <section className="panel" style={{ marginBottom: 18 }}>
          <div className="panel-header"><h2>Edit initiative</h2></div>
          <div className="form-row" style={{ padding: "16px 18px 0" }}>
            <label>Name<input className="field" value={editName} onChange={(event) => setEditName(event.target.value)} /></label>
            <label>State<select className="field" value={editState} onChange={(event) => setEditState(event.target.value)}><option value="planned">Planned</option><option value="active">Active</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select></label>
          </div>
          <div className="form-row" style={{ padding: "0 18px" }}><label>Description<textarea className="field" rows={3} value={editDescription} onChange={(event) => setEditDescription(event.target.value)} /></label></div>
          <div className="form-row" style={{ padding: "0 18px 16px" }}>
            <label>Target date<input className="field" type="date" value={editTargetDate} onChange={(event) => setEditTargetDate(event.target.value)} /></label>
            <label>Progress source<select className="field" value={editProgressMode} onChange={(event) => setEditProgressMode(event.target.value as "manual" | "automatic")}><option value="automatic">Project evidence</option><option value="manual">Manual</option></select></label>
            <label>Progress %<input className="field" type="number" min="0" max="100" value={editProgress} disabled={editProgressMode === "automatic"} onChange={(event) => setEditProgress(Number(event.target.value))} /></label>
          </div>
          <div className="modal-footer" style={{ padding: "12px 18px" }}><Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button><Button onClick={() => void save()} disabled={saving || !editName.trim()}>{saving ? "Saving…" : "Save changes"}</Button></div>
        </section>
      ) : (
        <div className="metric-grid">
          <Metric icon={Activity} label="Progress" value={`${detail.rollup.progress}%`} foot={detail.rollup.progressSource === "manual" ? "Manual progress" : `Derived from ${detail.rollup.totalProjects} projects`} />
          <Metric icon={CircleDot} label="Projects" value={detail.rollup.totalProjects} foot={`${detail.rollup.atRiskProjectIds.length} require attention`} />
          <Metric icon={CalendarDays} label="Target date" value={detail.targetDate ? formatDate(detail.targetDate) : "—"} foot="Initiative target" />
        </div>
      )}
      {!editing && <div className="initiative-grid">{detail.projects.map((project) => (
        <article className="initiative-card" key={project.id}>
          <div className="panel-header" style={{ padding: 0, marginBottom: 8 }}><span className="label">{formatLabel(project.health ?? project.state)}</span><span className="date-cell">{project.targetDate ? formatDate(project.targetDate) : "No target date"}</span></div>
          <h2>{project.name}</h2>
          <p>{project.description ?? "No project description."}</p>
          <div className="initiative-meta">
            <span>{project.rollup.progress}% · {project.rollup.completedIssues}/{project.rollup.totalIssues} issues</span>
            <a className="filter-chip" href={`/w/${workspaceSlug}/roadmap?project=${project.id}`}>Open project evidence</a>
          </div>
          <div className="detail-issue-links">{(project.issues ?? []).slice(0, 5).map((issue) => <button className="filter-chip" key={issue.id} onClick={() => onSelect(issue)}>{issue.identifier}</button>)}</div>
        </article>
      ))}</div>}
    </div>
  );
}

function DetailList({ title, items }: { title: string; items: string[] }) {
  return <section className="panel"><div className="panel-header"><h2>{title}</h2><span>{items.length}</span></div>{items.length ? <ul style={{ margin: 0, padding: "0 16px 16px 31px", color: "var(--muted)", fontSize: 12, lineHeight: 1.8 }}>{items.map((item, index) => <li key={`${title}-${index}`}>{item}</li>)}</ul> : <div className="empty-settings">No {title.toLowerCase()} recorded.</div>}</section>;
}
// Demand inbox is implemented in the persisted, standalone DemandView component.

function SettingsView({ announce, currentUser }: { announce: (message: string) => void; currentUser: CurrentUser }) {
  const [tab, setTab] = useState("Integrations");
  const [health, setHealth] = useState<IntegrationHealth[]>([]);
  const [artifacts, setArtifacts] = useState<Record<string, IntegrationArtifactSummary[]>>({});
  const [expandedIntegrationId, setExpandedIntegrationId] = useState<string | null>(null);
  const loadHealth = useCallback(async () => {
    const response = await fetch("/api/v1/integrations", { cache: "no-store" });
    if (!response.ok) return;
    const body = await response.json() as { data?: IntegrationHealth[] };
    setHealth(body.data ?? []);
  }, []);
  useEffect(() => {
    let active = true;
    void fetch("/api/v1/integrations", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) return;
      const body = await response.json() as { data?: IntegrationHealth[] };
      if (active) setHealth(body.data ?? []);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const replayWebhook = async (integrationId: string, webhookEventId: string) => {
    try {
      const response = await fetch(`/api/v1/integrations/${integrationId}/webhooks/${webhookEventId}/replay`, { method: "POST", headers: { "idempotency-key": crypto.randomUUID() } });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Webhook replay failed.");
      announce("Webhook replay queued.");
      await loadHealth();
    } catch (error) { announce(error instanceof Error ? error.message : "Webhook replay failed."); }
  };
  const replayDelivery = async (integrationId: string, deliveryId: string) => {
    try {
      const response = await fetch(`/api/v1/integrations/${integrationId}/deliveries/${deliveryId}/replay`, { method: "POST", headers: { "idempotency-key": crypto.randomUUID() } });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Delivery replay failed.");
      announce("Slack delivery replay queued.");
      await loadHealth();
    } catch (error) { announce(error instanceof Error ? error.message : "Delivery replay failed."); }
  };
  const toggleEvidence = async (integrationId: string) => {
    if (expandedIntegrationId === integrationId) { setExpandedIntegrationId(null); return; }
    setExpandedIntegrationId(integrationId);
    if (artifacts[integrationId]) return;
    try {
      const response = await fetch(`/api/v1/integrations/${integrationId}/artifacts`, { cache: "no-store" });
      const body = await response.json() as { data?: IntegrationArtifactSummary[]; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Integration evidence could not be loaded.");
      setArtifacts((current) => ({ ...current, [integrationId]: body.data ?? [] }));
    } catch (error) { announce(error instanceof Error ? error.message : "Integration evidence could not be loaded."); }
  };
  const integrations = [["GL", "GitLab", "Repositories, merge requests, commits, and pipeline events", "gitlab"], ["S", "Slack", "Notifications and issue actions in #product-delivery", "slack"], ["G", "Google Workspace", "Identity and document links", "google"], ["F", "Figma", "Design and prototype links", "figma"]] as const;
  return <div className="page"><PageHeader title="Workspace settings" description="Manage your members, workflows, integrations, and data boundaries."/><div className="settings-layout"><nav className="settings-nav">{["General", "Members", "Teams", "Workflows", "Labels", "Integrations", "Import center", "API & MCP", "AI assistant", "Agent execution"].map((item) => <button key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</nav><section className="settings-section"><div className="settings-section-head"><h2>{tab}</h2><p>{tab === "Integrations" ? "Connect delivery signals and collaboration tools to Curve." : tab === "Agent execution" ? "Configure governed providers, repositories, and execution policies without storing credentials in Curve." : `Configure ${tab.toLowerCase()} for the Curve workspace.`}</p></div>{tab === "Integrations" ? <div>{integrations.map(([icon, name, description, provider]) => {
    const item = health.find((entry) => entry.provider.toLowerCase() === provider);
    const state = item?.health ?? (item?.credentialConfigured ? "healthy" : "needs_configuration");
    const connected = Boolean(item?.credentialConfigured && state !== "needs_configuration");
    const healthClass = state === "healthy" ? "health-on_track" : state === "processing" ? "health-at_risk" : "health-off_track";
    const webhook = item?.lastWebhook;
    const delivery = item?.recentDeliveries?.[0];
    return <div key={name}>
      <div className="integration-row">
        <div className="integration-icon">{icon}</div>
        <div className="integration-copy"><strong>{name}</strong><span>{description}{webhook ? ` · Last event ${formatDate(webhook.receivedAt)} · ${webhook.status} (${webhook.attempts} attempt${webhook.attempts === 1 ? "" : "s"})` : " · No webhook events"}{delivery ? ` · Delivery ${delivery.status} (${delivery.attempts} attempt${delivery.attempts === 1 ? "" : "s"})` : ""}{item?.lastErrorClass ? ` · ${item.lastErrorClass}` : ""}{item?.secretRotationDueAt ? ` · Secret rotation due ${formatDate(item.secretRotationDueAt)}` : ""}</span></div>
        {item && <span className={`health ${healthClass}`}><span />{webhook?.status === "failed" || webhook?.status === "dead_letter" || delivery?.status === "failed" || delivery?.status === "dead_letter" ? "Attention" : state.replaceAll("_", " ")}</span>}
        {item && webhook?.replayAvailable && <Button variant="ghost" size="sm" onClick={() => void replayWebhook(item.id, webhook.id)}>Replay event</Button>}
        {item && delivery?.replayAvailable && <Button variant="ghost" size="sm" onClick={() => void replayDelivery(item.id, delivery.id)}>Replay delivery</Button>}
        {item && provider === "gitlab" && <Button variant="ghost" size="sm" aria-expanded={expandedIntegrationId === item.id} onClick={() => void toggleEvidence(item.id)}>Evidence</Button>}
        <Button variant="secondary" size="sm" onClick={() => announce(`${name} settings opened`)}>{connected ? "Connected" : name === "Google Workspace" ? "Google sign-in" : "Configure"}</Button>
      </div>
      {item && expandedIntegrationId === item.id && <section className="panel" aria-label={`${name} normalized evidence`} style={{ margin: "0 12px 12px", padding: 12 }}>
        <strong style={{ fontSize: 12 }}>Normalized delivery evidence</strong>
        {(artifacts[item.id] ?? []).length ? <div className="activity-list">{(artifacts[item.id] ?? []).slice(0, 20).map((artifact) => <article className="activity-row" key={artifact.id}><span className="activity-dot" /><span><strong>{artifact.kind.replaceAll("_", " ")}</strong><small>{artifact.externalId}{artifact.ref ? ` · ${artifact.ref}` : ""}{artifact.status ? ` · ${artifact.status}` : ""}{artifact.occurredAt ? ` · ${formatDate(artifact.occurredAt)}` : ""}</small></span>{artifact.url && <a href={artifact.url} target="_blank" rel="noreferrer">Open</a>}</article>)}</div> : <div className="empty-settings">No normalized repository evidence has been processed yet.</div>}
      </section>}
    </div>;
  })}</div> : tab === "Agent execution" ? <AgentConfigurationSettings announce={announce} canManage={currentUser.role === "admin" || currentUser.role === "manager"} /> : <EmptySettings tab={tab} announce={announce} />}</section></div></div>;
}

type AgentConfigurationData = { providers: Array<{ id: string; name: string; provider: string; allowedScopes?: string[]; status?: string }>; environments: Array<{ id: string; name: string; repositoryUrl: string; defaultRevision?: string | null; filesystemRoot: string; maxRuntimeSec: number; maxBudgetCents: number; status?: string }>; policies: Array<{ id: string; name: string; version: number; allowedProviders: string[]; allowedCommands: string[]; deniedPaths: string[]; approvalClasses: string[]; allowExternalNetwork: boolean; allowPullRequest: boolean; allowMerge: boolean; allowDeployment: boolean; maxRuntimeSec: number; maxBudgetCents: number; isActive?: boolean }> };
const formatAgentLabel = (value: string) => value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const label = formatAgentLabel;

function AgentConfigurationSettings({ announce, canManage }: { announce: (message: string) => void; canManage: boolean }) {
  const [configuration, setConfiguration] = useState<AgentConfigurationData | null>(null);
  const [loading, setLoading] = useState(true);
  const [kind, setKind] = useState<"provider" | "environment" | "policy">("provider");
  const [name, setName] = useState("");
  const [provider, setProvider] = useState("codex");
  const [credentialRef, setCredentialRef] = useState("");
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [defaultRevision, setDefaultRevision] = useState("HEAD");
  const [filesystemRoot, setFilesystemRoot] = useState("/workspace");
  const [allowedProviders, setAllowedProviders] = useState("codex");
  const [allowedCommands, setAllowedCommands] = useState("npm test, npm run lint, npm run typecheck");
  const [deniedPaths, setDeniedPaths] = useState(".env, .git/credentials");
  const [approvalClasses, setApprovalClasses] = useState<string[]>(["external_network", "pull_request", "deployment"]);
  const [allowExternalNetwork, setAllowExternalNetwork] = useState(false);
  const [allowPullRequest, setAllowPullRequest] = useState(false);
  const [allowMerge, setAllowMerge] = useState(false);
  const [allowDeployment, setAllowDeployment] = useState(false);
  const [maxRuntimeSec, setMaxRuntimeSec] = useState(3_600);
  const [maxBudgetCents, setMaxBudgetCents] = useState(0);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!canManage) { setLoading(false); return; }
    try { const response = await fetch("/api/v1/agent/configuration", { cache: "no-store" }); const body = await response.json() as { data?: AgentConfigurationData; error?: { message?: string } }; if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Agent configuration could not be loaded."); setConfiguration(body.data); }
    catch (error) { announce(error instanceof Error ? error.message : "Agent configuration could not be loaded."); }
    finally { setLoading(false); }
  }, [announce, canManage]);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  const csv = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);
  const toggleApprovalClass = (value: string) => setApprovalClasses((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]);
  const create = async () => {
    if (!name.trim()) { announce("A configuration name is required."); return; }
    if (kind === "provider" && !credentialRef.trim()) { announce("Provide a secret-manager reference, never a credential value."); return; }
    if (kind === "environment" && !repositoryUrl.trim()) { announce("A repository URL is required."); return; }
    setSaving(true);
    const input = kind === "provider" ? { kind, name: name.trim(), provider: provider.trim(), credentialRef: credentialRef.trim(), allowedScopes: ["repository.read", "branch.write"] } : kind === "environment" ? { kind, name: name.trim(), repositoryUrl: repositoryUrl.trim(), defaultRevision: defaultRevision.trim() || undefined, filesystemRoot: filesystemRoot.trim(), networkPolicy: { mode: allowExternalNetwork ? "allowlisted" : "deny" }, commandPolicy: { note: "Commands are controlled by the selected execution policy." }, maxRuntimeSec, maxBudgetCents } : { kind, name: name.trim(), allowedProviders: csv(allowedProviders), allowedCommands: csv(allowedCommands), deniedPaths: csv(deniedPaths), approvalClasses, allowExternalNetwork, allowPullRequest, allowMerge, allowDeployment, maxRuntimeSec, maxBudgetCents };
    try { const response = await fetch("/api/v1/agent/configuration", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(input) }); const body = await response.json() as { error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "Agent configuration could not be saved."); setName(""); setCredentialRef(""); await load(); announce(`${kind[0].toUpperCase() + kind.slice(1)} configuration saved with an audit record.`); }
    catch (error) { announce(error instanceof Error ? error.message : "Agent configuration could not be saved."); }
    finally { setSaving(false); }
  };

  if (!canManage) return <div className="empty-settings"><Bot size={24} /><strong>Manager authorization required</strong><p>Provider references, environments, and execution policies are controlled by workspace administrators and team managers.</p></div>;
  if (loading) return <div className="empty-settings">Loading governed agent configuration…</div>;
  return <div className="agent-settings"><div className="agent-config-grid"><section className="panel"><div className="panel-header"><div><h3>Configured resources</h3><p className="property-hint">Credential values never appear in this view; only secret references are retained.</p></div><span className="count-badge">{(configuration?.providers.length ?? 0) + (configuration?.environments.length ?? 0) + (configuration?.policies.length ?? 0)}</span></div><div className="agent-resource-list"><strong>Providers</strong>{configuration?.providers.length ? configuration.providers.map((item) => <div className="agent-resource" key={item.id}><span><b>{item.name}</b><small>{item.provider} · {item.status ?? "active"}</small></span><span>{(item.allowedScopes ?? []).join(", ") || "No scopes"}</span></div>) : <small className="property-hint">No active provider connections.</small>}<strong>Environments</strong>{configuration?.environments.length ? configuration.environments.map((item) => <div className="agent-resource" key={item.id}><span><b>{item.name}</b><small>{item.repositoryUrl} · {item.defaultRevision ?? "HEAD"}</small></span><span>{Math.round(item.maxBudgetCents / 100)} budget</span></div>) : <small className="property-hint">No active execution environments.</small>}<strong>Policies</strong>{configuration?.policies.length ? configuration.policies.map((item) => <div className="agent-resource" key={item.id}><span><b>{item.name} v{item.version}</b><small>{item.allowedCommands.length} commands · {item.approvalClasses.length} approval gates</small></span><span>{Math.round(item.maxBudgetCents / 100)} budget</span></div>) : <small className="property-hint">No active execution policies.</small>}</div></section><section className="panel"><div className="panel-header"><div><h3>Add governed configuration</h3><p className="property-hint">Each save creates an immutable audit event. Policies are versioned by name.</p></div></div><div className="form-row"><label>Resource type<select className="field" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}><option value="provider">Provider connection</option><option value="environment">Execution environment</option><option value="policy">Execution policy</option></select></label><label>Name<input className="field" value={name} onChange={(event) => setName(event.target.value)} placeholder="Product coding agent" /></label></div>{kind === "provider" && <><div className="form-row"><label>Provider key<input className="field" value={provider} onChange={(event) => setProvider(event.target.value)} placeholder="codex, claude, devin…" /></label><label>Secret reference<input className="field" value={credentialRef} onChange={(event) => setCredentialRef(event.target.value)} placeholder="env:CURVE_AGENT_TOKEN" /></label></div><p className="property-hint">Use a reference such as <code>env:CURVE_AGENT_TOKEN</code> or a vault path. Do not paste tokens, API keys, or passwords.</p></>}{kind === "environment" && <><div className="form-row"><label>Repository URL<input className="field" type="url" value={repositoryUrl} onChange={(event) => setRepositoryUrl(event.target.value)} placeholder="https://git.example.com/product/repo" /></label><label>Default revision<input className="field" value={defaultRevision} onChange={(event) => setDefaultRevision(event.target.value)} /></label></div><div className="form-row"><label>Filesystem root<input className="field" value={filesystemRoot} onChange={(event) => setFilesystemRoot(event.target.value)} /></label><label>Max budget (cents)<input className="field" type="number" min={0} value={maxBudgetCents} onChange={(event) => setMaxBudgetCents(Number(event.target.value))} /></label></div></>}{kind === "policy" && <><label>Allowed providers<input className="field" value={allowedProviders} onChange={(event) => setAllowedProviders(event.target.value)} placeholder="codex, claude" /><small className="property-hint">Comma-separated provider keys.</small></label><label>Allowed commands<textarea className="field" rows={2} value={allowedCommands} onChange={(event) => setAllowedCommands(event.target.value)} /></label><label>Denied paths<textarea className="field" rows={2} value={deniedPaths} onChange={(event) => setDeniedPaths(event.target.value)} /></label><fieldset className="agent-checks"><legend>Approval gates</legend>{["external_network", "pull_request", "merge", "deployment"].map((item) => <label key={item}><input type="checkbox" checked={approvalClasses.includes(item)} onChange={() => toggleApprovalClass(item)} />{label(item)}</label>)}</fieldset><div className="agent-checks"><label><input type="checkbox" checked={allowExternalNetwork} onChange={(event) => setAllowExternalNetwork(event.target.checked)} />Allow external network</label><label><input type="checkbox" checked={allowPullRequest} onChange={(event) => setAllowPullRequest(event.target.checked)} />Allow pull requests</label><label><input type="checkbox" checked={allowMerge} onChange={(event) => setAllowMerge(event.target.checked)} />Allow merge</label><label><input type="checkbox" checked={allowDeployment} onChange={(event) => setAllowDeployment(event.target.checked)} />Allow deployment</label></div><div className="form-row"><label>Max runtime (seconds)<input className="field" type="number" min={60} value={maxRuntimeSec} onChange={(event) => setMaxRuntimeSec(Number(event.target.value))} /></label><label>Max budget (cents)<input className="field" type="number" min={0} value={maxBudgetCents} onChange={(event) => setMaxBudgetCents(Number(event.target.value))} /></label></div></>}<div className="modal-footer" style={{ padding: "14px 0 0" }}><Button onClick={() => void create()} disabled={saving}>{saving ? "Saving…" : "Save governed configuration"}</Button></div></section></div></div>;
}

function EmptySettings({ tab, announce }: { tab: string; announce: (message: string) => void }) {
  const icons: Record<string, typeof Users> = { Members: Users, Teams: Blocks, Workflows: GitBranch, "Import center": Inbox, "API & MCP": Command, "AI assistant": Bot };
  const Icon = icons[tab] ?? Settings;
  return <div style={{ padding: "58px 30px", textAlign: "center" }}><div className="integration-icon" style={{ margin: "0 auto 13px", width: 42, height: 42 }}><Icon size={18} /></div><strong style={{ display: "block", marginBottom: 6 }}>{tab} are ready to configure</strong><p style={{ color: "var(--muted)", fontSize: 11, margin: "0 auto 16px", maxWidth: 360 }}>Workspace authorization and audit rules apply to every change in this area.</p><Button size="sm" onClick={() => announce(`${tab} configuration started`)}><Plus size={13} /> Configure {tab.toLowerCase()}</Button></div>;
}

function CreateIssueDialog({ teams, workspaceId, onClose, onCreate }: { teams: Team[]; workspaceId: string; onClose: () => void; onCreate: (draft: IssueDraft) => Promise<boolean> }) {
  const savedDraft = typeof window === "undefined" ? null : parseIssueDraft(window.sessionStorage.getItem(issueDraftKey(workspaceId)));
  const [title, setTitle] = useState(savedDraft?.title ?? ""); const [description, setDescription] = useState(savedDraft?.description ?? ""); const [teamId, setTeamId] = useState(savedDraft?.teamId ?? teams[0]?.id ?? ""); const [priority, setPriority] = useState<Priority>(savedDraft?.priority ?? "medium");
  const input = useRef<HTMLInputElement>(null);
  const dialogRef = useDialogFocus<HTMLFormElement>(input);
  useEffect(() => { window.sessionStorage.setItem(issueDraftKey(workspaceId), JSON.stringify({ title, description, teamId, priority })); }, [description, priority, teamId, title, workspaceId]);
  const submit = async () => { if (title.trim() && teamId && await onCreate({ title: title.trim(), description: description.trim(), teamId, priority })) window.sessionStorage.removeItem(issueDraftKey(workspaceId)); };
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="create-title" onSubmit={(event) => { event.preventDefault(); void submit(); }}><div className="modal-header"><div className="brand-mark" style={{ width: 26, height: 26, fontSize: 11 }}>C</div><h2 id="create-title">Create a new issue</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={16} /></button></div><div className="modal-body"><input ref={input} className="field title-field" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Issue title" aria-label="Issue title" required /><textarea className="field description-field" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add context, requirements, or acceptance criteria…" aria-label="Description"/><div className="form-row"><div><label htmlFor="team">Team</label><select id="team" className="field" value={teamId} onChange={(event) => setTeamId(event.target.value)}>{teams.map((team) => <option value={team.id} key={team.id}>{team.key} · {team.name}</option>)}</select></div><div><label htmlFor="priority">Priority<select id="priority" className="field" value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>{["urgent", "high", "medium", "low", "none"].map((item) => <option value={item} key={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></label></div></div></div><div className="modal-footer"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!title.trim() || !teamId}><Plus size={14} /> Create issue</Button></div></form></div>;
}

function SearchDialog({ issues, teams, states, actions, onClose, onSelect, onAction }: { issues: Issue[]; teams: Team[]; states: WorkflowState[]; actions: ActionItem[]; onClose: () => void; onSelect: (issue: Issue) => void; onAction: (action: ActionItem) => void }) {
  const [query, setQuery] = useState(""); const input = useRef<HTMLInputElement>(null); const dialogRef = useDialogFocus<HTMLDivElement>(input);
  const results = useMemo(() => { const value = query.trim().toLowerCase(); if (!value) return issues.slice(0, 7); return issues.filter((issue) => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(value)).slice(0, 10); }, [issues, query]);
  const actionResults = useMemo(() => { const value = query.trim().toLowerCase(); return actions.filter((action) => !value || `${action.label} ${action.description} ${action.category}`.toLowerCase().includes(value)).slice(0, 8); }, [actions, query]);
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><div ref={dialogRef} className="modal search-modal" role="dialog" aria-modal="true" aria-label="Search workspace and actions"><div className="search-box"><Search size={18} color="var(--faint)"/><input ref={input} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search issues and actions…" aria-label="Search"/><kbd>esc</kbd></div><div className="search-results">{actionResults.length > 0 && <><div className="eyebrow" style={{ padding: "7px 9px 3px", color: "var(--faint)" }}>Actions</div>{actionResults.map((action) => <button className="search-result" style={{ width: "100%", border: 0, background: "transparent", textAlign: "left", opacity: action.available === false ? .58 : 1 }} aria-disabled={action.available === false} onClick={() => onAction(action)} key={action.id}><span className="search-result-icon"><Command size={14} /></span><span><strong>{action.label}</strong><span>{action.available === false ? action.disabledReason : action.description}</span></span><small>{action.shortcut ?? action.category}</small></button>)}</>}{results.length > 0 && <div className="eyebrow" style={{ padding: "7px 9px 3px", color: "var(--faint)" }}>{query ? "Results" : "Recently updated"}</div>}{results.map((issue) => { const state = stateFor(issue.stateId, states); return <button className="search-result" style={{ width: "100%", border: 0, background: "transparent", textAlign: "left" }} onClick={() => onSelect(issue)} key={issue.id}><span className="search-result-icon"><CircleDot size={14} /></span><span><strong>{issue.title}</strong><span>{issue.identifier} · {teams.find((team) => team.id === issue.teamId)?.name}</span></span><WorkflowStateBadge state={state} /></button>; })}{!results.length && !actionResults.length && <div className="search-empty"><Search size={24} style={{ margin: "0 auto 9px", opacity: .4 }} /><strong>No results for “{query}”</strong><p>Try an issue identifier, title, or action.</p></div>}</div></div></div>;
}

type IssueBlockSummary = { id: string; category: string; reason: string; startedAt: string; expectedResolutionAt?: string | null; escalationAt?: string | null; resolvedAt?: string | null; resolution?: string | null };
type ArchitectureSnapshotOption = { id: string; revision: string; capturedAt: string };
type ArchitectureComponentOption = { key: string; name: string; kind: string };
type ArchitectureIssueLink = { id: string; snapshotId: string; componentKey: string; relation: string; snapshot?: ArchitectureSnapshotOption | null; component?: ArchitectureComponentOption | null };

function IssueArchitectureLinks({ issueId, announce }: { issueId: string; announce: (message: string) => void }) {
  const [links, setLinks] = useState<ArchitectureIssueLink[]>([]);
  const [snapshots, setSnapshots] = useState<ArchitectureSnapshotOption[]>([]);
  const [components, setComponents] = useState<ArchitectureComponentOption[]>([]);
  const [snapshotId, setSnapshotId] = useState("");
  const [componentKey, setComponentKey] = useState("");
  const [relation, setRelation] = useState("changes");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([fetch(`/api/v1/issues/${issueId}/architecture-links`, { cache: "no-store" }), fetch("/api/v1/architecture/snapshots", { cache: "no-store" })]).then(async ([linksResponse, snapshotsResponse]) => {
      const linksBody = await linksResponse.json() as { data?: ArchitectureIssueLink[]; error?: { message?: string } };
      const snapshotsBody = await snapshotsResponse.json() as { data?: ArchitectureSnapshotOption[]; error?: { message?: string } };
      if (!linksResponse.ok || !snapshotsResponse.ok) throw new Error(linksBody.error?.message ?? snapshotsBody.error?.message ?? "Architecture links could not be loaded.");
      if (active) { const nextSnapshots = snapshotsBody.data ?? []; setLinks(linksBody.data ?? []); setSnapshots(nextSnapshots); setSnapshotId(nextSnapshots[0]?.id ?? ""); }
    }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Architecture links could not be loaded."); });
    return () => { active = false; };
  }, [announce, issueId]);
  useEffect(() => {
    if (!snapshotId) return;
    let active = true;
    void fetch(`/api/v1/architecture/snapshots/${snapshotId}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: { components?: ArchitectureComponentOption[] }; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Architecture components could not be loaded.");
      if (active) { const next = body.data?.components ?? []; setComponents(next); setComponentKey(next[0]?.key ?? ""); }
    }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Architecture components could not be loaded."); });
    return () => { active = false; };
  }, [announce, snapshotId]);
  const linkComponent = async () => {
    if (!snapshotId || !componentKey || saving) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/v1/issues/${issueId}/architecture-links`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ snapshotId, componentKey, relation }) });
      const body = await response.json() as { data?: ArchitectureIssueLink; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Architecture link could not be created.");
      const snapshot = snapshots.find((candidate) => candidate.id === snapshotId) ?? null;
      const component = components.find((candidate) => candidate.key === componentKey) ?? null;
      setLinks((current) => [{ ...body.data!, snapshot, component }, ...current.filter((candidate) => candidate.id !== body.data!.id)]);
      announce("Architecture component linked to the issue.");
    } catch (error) { announce(error instanceof Error ? error.message : "Architecture link could not be created."); }
    finally { setSaving(false); }
  };
  return <section className="detail-section"><h3>Architecture context · {links.length}</h3>{links.length ? <div className="activity-list">{links.map((link) => <div className="activity-row" key={link.id}><span className="activity-dot" /><span><strong>{link.component?.name ?? link.componentKey}</strong><small style={{ display: "block", color: "var(--muted)" }}>{link.relation.replace("_", " ")} · {link.snapshot?.revision ?? "snapshot"}</small></span></div>)}</div> : <p className="property-hint">No architecture component is linked yet.</p>}{snapshots.length ? <div className="form-row" style={{ marginTop: 10 }}><label>Snapshot<select className="field" value={snapshotId} onChange={(event) => setSnapshotId(event.target.value)}>{snapshots.map((snapshot) => <option value={snapshot.id} key={snapshot.id}>{snapshot.revision}</option>)}</select></label><label>Component<select className="field" value={componentKey} onChange={(event) => setComponentKey(event.target.value)}>{components.map((component) => <option value={component.key} key={component.key}>{component.name} · {component.kind}</option>)}</select></label><label>Relation<select className="field" value={relation} onChange={(event) => setRelation(event.target.value)}>{["changes", "depends_on", "risks", "owns", "validates"].map((candidate) => <option value={candidate} key={candidate}>{candidate.replace("_", " ")}</option>)}</select></label><Button size="sm" onClick={() => void linkComponent()} disabled={saving || !componentKey}>{saving ? "Linking…" : "Link"}</Button></div> : <small className="property-hint">Create an architecture snapshot to associate evidence-backed components.</small>}</section>;
}

function IssueDrawer({ issue, teams, workflows, projects, states, currentUser, workspaceSlug, onClose, onStateChange, onUpdate, onComment, announce }: { issue: Issue; teams: Team[]; workflows: Workflow[]; projects: Project[]; states: WorkflowState[]; currentUser: Person; workspaceSlug: string; onClose: () => void; onStateChange: (issueId: string, stateId: string) => Promise<void>; onUpdate: (issueId: string, patch: { title?: string; description?: string; priority?: Priority; dueDate?: string | null }) => Promise<void>; onComment: (issueId: string, body: string) => Promise<Issue>; announce: (message: string) => void }) {
  const [comment, setComment] = useState(""); const [comments, setComments] = useState(issue.comments); const [editingCommentId, setEditingCommentId] = useState<string | null>(null); const [editingCommentBody, setEditingCommentBody] = useState(""); const [moreOpen, setMoreOpen] = useState(false); const [blocks, setBlocks] = useState<IssueBlockSummary[]>([]); const [blockReason, setBlockReason] = useState(""); const [editing, setEditing] = useState(false); const [saving, setSaving] = useState(false); const [editTitle, setEditTitle] = useState(issue.title); const [editDescription, setEditDescription] = useState(issue.description); const [editPriority, setEditPriority] = useState<Priority>(issue.priority); const [editDueDate, setEditDueDate] = useState(issue.dueDate ?? ""); const state = stateFor(issue.stateId, states);
  const workflowId = teams.find((team) => team.id === issue.teamId)?.workflowId;
  const workflow = workflows.find((candidate) => candidate.id === workflowId);
  const allowedStateIds = new Set([issue.stateId, ...(workflow?.transitions.filter((transition) => transition.from === issue.stateId).map((transition) => transition.to) ?? [])]);
  const allowedStates = states.filter((candidate) => allowedStateIds.has(candidate.id));
  useEffect(() => { let active = true; void fetch(`/api/v1/issues/${issue.id}/blocks`, { cache: "no-store" }).then(async (response) => { if (!response.ok) return; const body = await response.json() as { data?: IssueBlockSummary[] }; if (active) setBlocks(body.data ?? []); }).catch(() => undefined); return () => { active = false; }; }, [issue.id]);
  const submitComment = () => { const body = comment.trim(); if (!body) return; void onComment(issue.id, body).then((updated) => { setComments(updated.comments); setComment(""); announce("Comment added"); }).catch((error) => announce(error instanceof Error ? error.message : "Comment creation failed.")); };
  const startEditComment = (item: Comment) => { setEditingCommentId(item.id); setEditingCommentBody(item.body); };
  const cancelEditComment = () => { setEditingCommentId(null); setEditingCommentBody(""); };
  const saveComment = async (item: Comment) => { const body = editingCommentBody.trim(); if (!body || body === item.body) { cancelEditComment(); return; } try { const response = await fetch(`/api/v1/issues/${issue.id}/comments/${item.id}`, { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ body }) }); const result = await response.json() as { data?: Comment; error?: { message?: string } }; if (!response.ok || !result.data) throw new Error(result.error?.message ?? "Comment could not be updated."); setComments((current) => current.map((candidate) => candidate.id === item.id ? result.data! : candidate)); announce("Comment updated"); cancelEditComment(); } catch (error) { announce(error instanceof Error ? error.message : "Comment update failed."); } };
  const addBlock = async () => { const reason = blockReason.trim(); if (!reason) return; const response = await fetch(`/api/v1/issues/${issue.id}/blocks`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ category: "delivery", reason }) }); const body = await response.json() as { data?: IssueBlockSummary; error?: { message?: string } }; if (!response.ok || !body.data) { announce(body.error?.message ?? "Blocker could not be recorded."); return; } setBlocks((current) => [body.data!, ...current]); setBlockReason(""); announce("Blocker recorded; it remains part of WIP."); };
  const resolveBlock = async (block: IssueBlockSummary) => { const response = await fetch(`/api/v1/kanban/blocks/${block.id}/resolve`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ resolution: "Resolved from the issue drawer." }) }); if (!response.ok) { const body = await response.json() as { error?: { message?: string } }; announce(body.error?.message ?? "Blocker could not be resolved."); return; } setBlocks((current) => current.map((candidate) => candidate.id === block.id ? { ...candidate, resolvedAt: new Date().toISOString(), resolution: "Resolved from the issue drawer." } : candidate)); announce("Blocker resolved."); };
  const saveIssue = async () => { const title = editTitle.trim(); if (!title) { announce("An issue title is required."); return; } setSaving(true); try { await onUpdate(issue.id, { title, description: editDescription.trim(), priority: editPriority, dueDate: editDueDate || null }); setEditing(false); } catch (error) { announce(error instanceof Error ? error.message : "Issue update failed."); } finally { setSaving(false); } };
  return <><button className="drawer-backdrop" onClick={onClose} aria-label="Close issue detail" /><aside className="detail-drawer" aria-label={`${issue.identifier} details`}><div className="drawer-head"><WorkflowStateBadge state={state} compact /><span className="issue-id">{issue.identifier}</span><div className="drawer-head-spacer"/><Button variant="ghost" size="sm" onClick={() => setEditing((current) => !current)}>{editing ? "Cancel" : "Edit"}</Button><Button variant="ghost" size="sm" onClick={() => announce("AI summary generated")}><Sparkles size={13} /> Summarize</Button><div style={{ position: "relative" }}><button type="button" className="icon-button" aria-label="More actions" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((current) => !current)}><MoreHorizontal size={16} /></button>{moreOpen && <div className="overflow-menu" role="menu" aria-label={`Actions for ${issue.identifier}`}><button role="menuitem" onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}/w/${workspaceSlug}/issues?selected=${issue.id}`); setMoreOpen(false); announce("Issue link copied"); }}>Copy issue link</button><button role="menuitem" disabled>Archive issue</button><button role="menuitem" disabled>Delete issue</button></div>}</div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={16} /></button></div><div className="drawer-content">{editing ? <section className="detail-section" aria-label="Edit issue"><label className="property-label" htmlFor="issue-edit-title">Title</label><input id="issue-edit-title" className="field" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} /><label className="property-label" htmlFor="issue-edit-description">Description</label><textarea id="issue-edit-description" className="field description-field" value={editDescription} onChange={(event) => setEditDescription(event.target.value)} /><div className="form-row"><label><span className="property-label">Priority</span><select className="field" value={editPriority} onChange={(event) => setEditPriority(event.target.value as Priority)}>{["urgent", "high", "medium", "low", "none"].map((candidate) => <option value={candidate} key={candidate}>{candidate[0].toUpperCase() + candidate.slice(1)}</option>)}</select></label><label><span className="property-label">Due date</span><input className="field" type="date" value={editDueDate} onChange={(event) => setEditDueDate(event.target.value)} /></label></div><div className="modal-footer" style={{ padding: "14px 0 0" }}><Button variant="secondary" type="button" onClick={() => setEditing(false)}>Cancel</Button><Button type="button" onClick={() => void saveIssue()} disabled={saving || !editTitle.trim()}>{saving ? "Saving…" : "Save changes"}</Button></div></section> : <><h1 className="drawer-title">{issue.title}</h1><p className="drawer-description">{issue.description || "Add a description to give the team more context."}</p></>}<div className="properties"><div className="property"><span className="property-label">Status</span><select value={issue.stateId} onChange={(event) => onStateChange(issue.id, event.target.value)} className="field" style={{ padding: "5px 7px", fontSize: 11 }}>{allowedStates.map((candidate) => <option value={candidate.id} key={candidate.id}>{candidate.name}</option>)}</select>{workflow && <small className="property-hint">Only workflow-approved transitions are available.</small>}</div><div className="property"><span className="property-label">Priority</span><PriorityIcon priority={issue.priority} withLabel /></div><div className="property"><span className="property-label">Assignees</span><AvatarStack people={issue.assignees} /></div><div className="property"><span className="property-label">Team</span><span>{teams.find((team) => team.id === issue.teamId)?.name}</span></div><div className="property"><span className="property-label">Project</span><span>{projects.find((project) => project.id === issue.projectId)?.name ?? "No project"}</span></div><div className="property"><span className="property-label">Due date</span><span>{issue.dueDate ? formatDate(issue.dueDate) : "No due date"}</span></div></div>{issue.blockedReason && <div style={{ marginTop: 16, padding: 11, borderRadius: 8, background: "#fff1f1", color: "#b91c1c", fontSize: 11 }}><strong>Blocked:</strong> {issue.blockedReason}</div>}<AgentRunPanel issueId={issue.id} announce={announce} /><IssueArchitectureLinks issueId={issue.id} announce={announce} /><section className="detail-section"><h3>Blockers · {blocks.filter((block) => !block.resolvedAt).length} open</h3>{blocks.map((block) => <div className="activity-row" key={block.id}><span className={`activity-dot ${block.resolvedAt ? "resolved" : "blocked"}`} /><span><strong>{block.category}</strong> · {block.reason}<small style={{ display: "block", color: "var(--muted)" }}>{block.resolvedAt ? `Resolved ${formatDate(block.resolvedAt)}` : `Open since ${formatDate(block.startedAt)}`}</small></span>{!block.resolvedAt && <Button variant="ghost" size="sm" onClick={() => void resolveBlock(block)}>Resolve</Button>}</div>)}<div className="comment-compose"><input className="field" placeholder="Record a blocker…" value={blockReason} onChange={(event) => setBlockReason(event.target.value)} aria-label="Blocker reason"/><Button size="sm" onClick={() => void addBlock()} disabled={!blockReason.trim()}>Block</Button></div></section>{issue.gitlabLinks?.map((link) => <section className="detail-section" key={link.title}><h3>GitLab activity</h3><a className="gitlab-card" href={link.url} target="_blank" rel="noreferrer"><span className="gitlab-icon">GL</span><span className="gitlab-card-copy"><strong>{link.title}</strong><span>{link.status}</span></span><ChevronRight size={14} color="var(--faint)" /></a></section>)}<section className="detail-section"><h3>Discussion · {comments.length}</h3>{comments.map((item) => <div className="comment" key={item.id}><AvatarStack people={[item.author]} /><div className="comment-body"><strong>{item.author.name}<time>{formatDate(item.createdAt)}{item.editedAt && <span> · edited {formatDate(item.editedAt)}</span>}</time></strong>{editingCommentId === item.id ? <div className="comment-edit"><input className="field" value={editingCommentBody} onChange={(event) => setEditingCommentBody(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") saveComment(item); if (event.key === "Escape") cancelEditComment(); }} aria-label="Edit comment" /><div className="comment-edit-actions"><Button size="sm" onClick={() => void saveComment(item)} disabled={!editingCommentBody.trim() || editingCommentBody.trim() === item.body}>Save</Button><Button variant="secondary" size="sm" onClick={cancelEditComment}>Cancel</Button></div></div> : <><span>{item.body}</span>{item.author.id === currentUser.id && <button className="comment-edit-button" onClick={() => startEditComment(item)} aria-label={`Edit comment by ${item.author.name}`}>Edit</button>}</>}</div></div>)}<div className="comment-compose"><input className="field" placeholder="Leave a comment…" value={comment} onChange={(event) => setComment(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") submitComment(); }} aria-label="Comment"/><Button size="icon" onClick={submitComment} disabled={!comment.trim()} aria-label="Send comment"><MessageSquare size={14} /></Button></div></section><section className="detail-section"><h3>Activity</h3>{issue.activities.length ? issue.activities.map((activity) => <div className="activity-row" key={activity.id}><span className="activity-dot"/><span><strong>{activity.actor.name}</strong> {activity.action} · {activity.detail}</span></div>) : <div className="activity-row"><span className="activity-dot"/><span>{currentUser.name} created this issue</span></div>}</section></div></aside></>;
}
