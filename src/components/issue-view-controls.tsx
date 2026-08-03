"use client";

import { useMemo, useState, useEffect } from "react";
import { Bell, BellOff, Filter, Save, SlidersHorizontal, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { filterAstSchema, parseFilterAst, serializeFilterAst, type FilterAst } from "@/modules/work/application/filter";
import { issueVisibleFields, normalizeVisibleIssueFields } from "@/modules/work/application/issue-display";
import type { Team, WorkflowState } from "@/modules/work/domain/types";

type SavedView = { id: string; name: string; definition: unknown; visibility: "private" | "team" | "workspace"; isFavorite: boolean; version: number };
type ViewPreference = { scopeType: string; scopeId?: string | null; outcome: string; channel: string; enabled: boolean };

type Props = {
  workspaceId: string;
  teams: Team[];
  states: WorkflowState[];
  announce: (message: string) => void;
};

const defaultAst = (workspaceId: string): FilterAst => filterAstSchema.parse({ version: 1, entity: "issue", scope: { workspaceId }, predicates: [], layout: "list", density: "comfortable" });

function currentAst(value: string | null, workspaceId: string) {
  if (!value) return defaultAst(workspaceId);
  try {
    const parsed = parseFilterAst(value);
    return parsed.scope.workspaceId === workspaceId ? parsed : defaultAst(workspaceId);
  } catch {
    return defaultAst(workspaceId);
  }
}

function predicateValue(ast: FilterAst, field: string) {
  const predicate = ast.predicates.find((candidate) => candidate.field === field && candidate.operator === "eq");
  return predicate?.value == null ? "" : String(predicate.value);
}

function withSelections(base: FilterAst, selections: { teamId: string; stateId: string; priority: string; classOfService: string }) {
  const fields = new Map<string, unknown>([
    ["teamId", selections.teamId],
    ["stateId", selections.stateId],
    ["priority", selections.priority],
    ["classOfService", selections.classOfService],
  ]);
  return filterAstSchema.parse({ ...base, scope: { ...base.scope, teamId: selections.teamId || undefined }, predicates: [...fields.entries()].filter(([, value]) => value).map(([field, value]) => ({ field, operator: "eq", value })) });
}

export function IssueViewControls({ workspaceId, teams, states, announce }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const filterParam = params.get("filter");
  const layoutParam = params.get("layout");
  const ast = useMemo(() => {
    const base = currentAst(filterParam, workspaceId);
    return filterAstSchema.parse({ ...base, layout: layoutParam === "board" || layoutParam === "table" || layoutParam === "list" ? layoutParam : base.layout });
  }, [filterParam, layoutParam, workspaceId]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [views, setViews] = useState<SavedView[]>([]);
  const [viewPreferences, setViewPreferences] = useState<ViewPreference[]>([]);
  const [viewName, setViewName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "team" | "workspace">("private");
  const [teamId, setTeamId] = useState(() => predicateValue(ast, "teamId"));
  const [stateId, setStateId] = useState(() => predicateValue(ast, "stateId"));
  const [priority, setPriority] = useState(() => predicateValue(ast, "priority"));
  const [classOfService, setClassOfService] = useState(() => predicateValue(ast, "classOfService"));

  useEffect(() => {
    let active = true;
    void Promise.all([fetch("/api/v1/views?entity=issue", { cache: "no-store" }), fetch("/api/v1/kanban/notification-preferences", { cache: "no-store" })]).then(async ([viewsResponse, preferencesResponse]) => {
      if (!viewsResponse.ok || !preferencesResponse.ok) return;
      const [viewsBody, preferencesBody] = await Promise.all([viewsResponse.json(), preferencesResponse.json()]) as [{ data?: SavedView[] }, { data?: ViewPreference[] }];
      if (active) { setViews(viewsBody.data ?? []); setViewPreferences(preferencesBody.data ?? []); }
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const selectedViewId = params.get("view");
  const selectedView = views.find((view) => view.id === selectedViewId);
  const followingSelectedView = Boolean(selectedViewId && viewPreferences.some((preference) => preference.scopeType === "view" && preference.scopeId === selectedViewId && preference.outcome === "view_updates" && preference.channel === "in_app" && preference.enabled));

  const replaceAst = (nextAst: FilterAst, extras: { view?: string; clearView?: boolean } = {}) => {
    const next = new URLSearchParams(params.toString());
    const normalized = filterAstSchema.parse(nextAst);
    if (normalized.layout === "list") next.delete("layout"); else next.set("layout", normalized.layout);
    if (normalized.predicates.length || normalized.scope.teamId || normalized.layout !== "list" || normalized.density !== "comfortable" || normalized.group || normalized.sort.length || normalized.visibleFields.length) next.set("filter", serializeFilterAst(normalized));
    else next.delete("filter");
    if (extras.view) next.set("view", extras.view);
    if (extras.clearView) next.delete("view");
    router.replace(`${window.location.pathname}?${next.toString()}`, { scroll: false });
  };

  const applyFilters = () => {
    replaceAst(withSelections(ast, { teamId, stateId, priority, classOfService }), { clearView: true });
    setFilterOpen(false);
    announce("Issue filters applied and saved in the URL.");
  };

  const updateDisplay = (patch: Partial<Pick<FilterAst, "group" | "density" | "layout" | "sort" | "visibleFields">>) => {
    replaceAst({ ...ast, ...patch }, { clearView: true });
    setDisplayOpen(false);
  };

  const saveView = async () => {
    const name = viewName.trim();
    if (!name) return;
    const response = await fetch("/api/v1/views", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ name, entityType: "issue", definition: ast, visibility, teamId: ast.scope.teamId ?? null, context: "issues", isFavorite: false }) });
    const body = await response.json() as { data?: SavedView; error?: { message?: string } };
    if (!response.ok || !body.data) { announce(body.error?.message ?? "The view could not be saved."); return; }
    setViews((current) => [body.data!, ...current.filter((view) => view.id !== body.data!.id)]);
    replaceAst(ast, { view: body.data.id });
    setViewName(""); setSaveOpen(false);
    announce(`Saved view “${name}”.`);
  };

  const loadView = (id: string) => {
    const view = views.find((candidate) => candidate.id === id);
    if (!view) return;
    try {
      const definition = filterAstSchema.parse(view.definition);
      replaceAst(definition, { view: view.id });
      announce(`Loaded view “${view.name}”.`);
    } catch { announce("This saved view is invalid and needs manager review."); }
  };

  const toggleFollow = async () => {
    if (!selectedViewId) return;
    const enabled = !followingSelectedView;
    const response = await fetch("/api/v1/kanban/notification-preferences", { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ scopeType: "view", scopeId: selectedViewId, outcome: "view_updates", channel: "in_app", enabled }) });
    const body = await response.json() as { data?: ViewPreference; error?: { message?: string } };
    if (!response.ok || !body.data) { announce(body.error?.message ?? "The view subscription could not be updated."); return; }
    setViewPreferences((current) => [...current.filter((preference) => !(preference.scopeType === "view" && preference.scopeId === selectedViewId && preference.outcome === "view_updates" && preference.channel === "in_app")), body.data!]);
    announce(enabled ? `Following “${selectedView?.name ?? "saved view"}”.` : `Unfollowed “${selectedView?.name ?? "saved view"}”.`);
  };

  return <>
    <div className="toolbar" aria-label="Issue view controls">
      <Button variant="ghost" size="sm" onClick={() => setFilterOpen((current) => !current)} aria-expanded={filterOpen}><Filter size={13} /> Filter{ast.predicates.length ? ` · ${ast.predicates.length}` : ""}</Button>
      <Button variant="ghost" size="sm" onClick={() => setDisplayOpen((current) => !current)} aria-expanded={displayOpen}><SlidersHorizontal size={13} /> Display</Button>
      <select className="field" aria-label="Saved issue view" value={params.get("view") ?? ""} onChange={(event) => loadView(event.target.value)} style={{ height: 30, maxWidth: 190, fontSize: 11 }}><option value="">Saved views</option>{views.map((view) => <option value={view.id} key={view.id}>{view.isFavorite ? "★ " : ""}{view.name}</option>)}</select>
      <Button variant="ghost" size="sm" onClick={() => setSaveOpen(true)}><Save size={13} /> Save view</Button>
      {selectedView && <Button variant="ghost" size="sm" onClick={() => void toggleFollow()} aria-pressed={followingSelectedView}>{followingSelectedView ? <BellOff size={13} /> : <Bell size={13} />}{followingSelectedView ? "Unfollow" : "Follow"}</Button>}
      {ast.scope.teamId && <button className="filter-chip" onClick={() => { const next = { ...ast, scope: { workspaceId } }; replaceAst(next, { clearView: true }); }}>Team filter <X size={11} /></button>}
      {ast.predicates.filter((predicate) => predicate.field !== "teamId").map((predicate) => <span className="filter-chip" key={predicate.field}>{predicate.field}: {String(predicate.value)} <button type="button" aria-label={`Remove ${predicate.field} filter`} onClick={() => { const next = { ...ast, predicates: ast.predicates.filter((candidate) => candidate.field !== predicate.field) }; replaceAst(next, { clearView: true }); }}><X size={11} /></button></span>)}
    </div>
    {filterOpen && <section className="panel" aria-label="Issue filters" style={{ marginBottom: 10 }}><div className="panel-header"><h2>Filter issues</h2><Button variant="ghost" size="sm" onClick={() => setFilterOpen(false)}>Close</Button></div><div className="form-row"><label>Team<select className="field" value={teamId} onChange={(event) => setTeamId(event.target.value)}><option value="">All teams</option>{teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select></label><label>Status<select className="field" value={stateId} onChange={(event) => setStateId(event.target.value)}><option value="">Any status</option>{states.map((state) => <option value={state.id} key={state.id}>{state.name}</option>)}</select></label><label>Priority<select className="field" value={priority} onChange={(event) => setPriority(event.target.value)}><option value="">Any priority</option>{["urgent", "high", "medium", "low", "none"].map((value) => <option value={value} key={value}>{value}</option>)}</select></label><label>Class<select className="field" value={classOfService} onChange={(event) => setClassOfService(event.target.value)}><option value="">Any class</option>{["standard", "fixed_date", "expedite", "intangible"].map((value) => <option value={value} key={value}>{value.replace("_", " ")}</option>)}</select></label></div><div className="modal-footer" style={{ padding: "12px 0 0" }}><Button variant="ghost" onClick={() => { setTeamId(""); setStateId(""); setPriority(""); setClassOfService(""); replaceAst(defaultAst(workspaceId), { clearView: true }); setFilterOpen(false); }}>Clear all</Button><Button onClick={applyFilters}>Apply filters</Button></div></section>}
    {displayOpen && <section className="panel" aria-label="Issue display options" style={{ marginBottom: 10 }}><div className="form-row"><label>Group by<select className="field" value={ast.group ?? "team"} onChange={(event) => updateDisplay({ group: event.target.value === "team" ? undefined : event.target.value })}><option value="team">Team</option><option value="status">Status</option></select></label><label>Sort by<select className="field" value={`${ast.sort[0]?.field ?? "updatedAt"}:${ast.sort[0]?.direction ?? "desc"}`} onChange={(event) => { const [field, direction] = event.target.value.split(":"); updateDisplay({ sort: [{ field, direction: direction as "asc" | "desc" }] }); }}><option value="updatedAt:desc">Recently updated</option><option value="createdAt:desc">Recently created</option><option value="priority:asc">Priority</option><option value="dueDate:asc">Due date</option><option value="title:asc">Title</option></select></label><label>Density<select className="field" value={ast.density} onChange={(event) => updateDisplay({ density: event.target.value as FilterAst["density"] })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></label></div><fieldset className="agent-checks" style={{ marginTop: 12 }}><legend>Visible fields</legend>{issueVisibleFields.map((field) => <label key={field}><input type="checkbox" checked={!ast.visibleFields.length || normalizeVisibleIssueFields(ast.visibleFields).includes(field)} onChange={(event) => { const current = new Set(normalizeVisibleIssueFields(ast.visibleFields.length ? ast.visibleFields : issueVisibleFields)); if (event.target.checked) current.add(field); else current.delete(field); updateDisplay({ visibleFields: [...current] }); }} />{field === "dueDate" ? "Due date" : field}</label>)}</fieldset></section>}
    {saveOpen && <section className="panel" role="dialog" aria-label="Save issue view" style={{ marginBottom: 10 }}><div className="form-row"><label>View name<input className="field" autoFocus value={viewName} onChange={(event) => setViewName(event.target.value)} placeholder="My active work" /></label><label>Visibility<select className="field" value={visibility} onChange={(event) => setVisibility(event.target.value as typeof visibility)}><option value="private">Private</option><option value="team">Team</option><option value="workspace">Workspace</option></select></label></div><div className="modal-footer" style={{ padding: "12px 0 0" }}><Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button><Button onClick={() => void saveView()} disabled={!viewName.trim()}>Save view</Button></div></section>}
  </>;
}

export function issueMatchesFilter(issue: Record<string, unknown>, ast: FilterAst) {
  return ast.predicates.every((predicate) => {
    const value = issue[predicate.field];
    if (predicate.operator === "eq") return String(value ?? "") === String(predicate.value ?? "");
    if (predicate.operator === "neq") return String(value ?? "") !== String(predicate.value ?? "");
    if (predicate.operator === "in") return (Array.isArray(predicate.value) ? predicate.value : [predicate.value]).map(String).includes(String(value ?? ""));
    if (predicate.operator === "not_in") return !(Array.isArray(predicate.value) ? predicate.value : [predicate.value]).map(String).includes(String(value ?? ""));
    if (predicate.operator === "contains") return String(value ?? "").toLowerCase().includes(String(predicate.value ?? "").toLowerCase());
    if (predicate.operator === "is_empty") return value == null || value === "";
    if (predicate.operator === "gte") return String(value ?? "") >= String(predicate.value ?? "");
    if (predicate.operator === "lte") return String(value ?? "") <= String(predicate.value ?? "");
    return true;
  });
}
