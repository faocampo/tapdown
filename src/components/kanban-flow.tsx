"use client";

import { DndContext, DragEndEvent, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, BarChart3, CalendarClock, CheckCircle2, CircleGauge, Download, FlaskConical, GripVertical, Play, RefreshCw, Settings2, ShieldCheck, TimerReset } from "lucide-react";
import { Button } from "@/components/ui/button";

type Sle = { status: "normal" | "warning" | "breached" | "unavailable"; ageSeconds?: number; targetSeconds?: number; probability?: number; progress?: number; dataQuality: string };
type BoardIssue = { id: string; identifier: string; title: string; stateId: string; version: number; classOfService: string; priority?: string; dueDate?: string; allowedStateIds: string[]; sle: Sle; blockedFromStateId?: string; latestResponsibleStart?: string; fixedDateRisk?: boolean };
type Limit = { id: string; name: string; stateIds: string[]; maxItems: number; currentItems: number; remaining: number; violated: boolean; observing: boolean; scope: string; recommendedMaxItems?: number };
type BoardData = { policy: { id: string; version: number; status: "observing" | "enforced"; commitmentStateId: string; deliveryStateId: string; sle: { probability: number; targetSeconds: number } }; limits: Limit[]; columns: Array<{ state: { id: string; name: string; color: string; position: number }; items: BoardIssue[] }>; oldestItemSeconds: number; generatedAt: string; permissions: { canOverrideWip: boolean; canManagePolicy: boolean } };
type DailyMetric = { date: string; wip: number; arrivals: number; commitments: number; deliveries: number; cancellations: number; blockedItems: number; blockedSeconds: number; dataQuality: string };
type CumulativeFlowMetric = { date: string; states: Array<{ stateId: string; wip: number }>; totalWip: number; dataQuality: string };
type MetricData = { metrics: { wip: number; throughput: number; workItemAgesSeconds: number[]; cycleTimesSeconds: number[]; blockedSeconds: number; activeSeconds: number; flowEfficiency: number | null; percentiles: Record<string, number | null>; dataQuality: Record<string, number>; daily: DailyMetric[]; cumulativeFlow: CumulativeFlowMetric[] }; previous: { wip: number; throughput: number }; definitions: Record<string, string> };
type FlowMetricDelta = { wip: number; throughput: number };
type TransitionResponse = { issue: Pick<BoardIssue, "id" | "stateId" | "version">; capacity?: { limits: Limit[] } | null; flowMetricDelta?: FlowMetricDelta };
type OverrideDialogState = { issue: BoardIssue; toStateId: string; limits: Limit[] };
type FullPolicy = { id: string; unitOfValueName: string; unitOfValueDescription: string; workingAgreement: string; commitmentStateId: string; deliveryStateId: string; states: BoardData["columns"][number]["state"][]; statePolicies: Array<{ stateId: string; flowKind: "queue" | "active" | "finished"; entryPolicy: string; exitPolicy: string; pullPolicy: string; blockingPolicy: string; completionPolicy: string }>; limits: Array<{ id: string; name: string; scope: string; stateIds: string[]; maxItems: number; classOfService?: string; allowOverride: boolean }>; serviceLevels: Array<{ id: string; probability: number; targetSeconds: number; classOfService?: string }>; classPolicies: Array<{ key: string; name: string; color: string; description: string; enabled: boolean; managerOnly: boolean }> };
type TeamOption = { id: string; key: string; name: string; color: string; workflowId: string };

const duration = (seconds = 0) => seconds < 86_400 ? `${Math.max(0, Math.round(seconds / 3_600))}h` : `${(seconds / 86_400).toFixed(seconds < 864_000 ? 1 : 0)}d`;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error?.message ?? "Request failed."), { code: body.error?.code, details: body.error?.details });
  return body.data as T;
}

export function KanbanFlowView({ announce, currentUserId }: { announce: (message: string) => void; currentUserId: string }) {
  const router = useRouter(); const searchParams = useSearchParams();
  const initialTab = searchParams.get("view");
  const [teamId, setTeamId] = useState(searchParams.get("team") ?? "");
  const [workflowId, setWorkflowId] = useState("");
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [tab, setTab] = useState<"board" | "analytics" | "policy" | "improvement">(initialTab === "analytics" || initialTab === "policy" || initialTab === "improvement" ? initialTab : "board");
  const [board, setBoard] = useState<BoardData | null>(null);
  const [metrics, setMetrics] = useState<MetricData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [overrideDialog, setOverrideDialog] = useState<OverrideDialogState | null>(null);

  useEffect(() => { void api<TeamOption[]>("/api/v1/teams").then((available) => { setTeams(available); const selected = available.find((team) => team.id === teamId) ?? available[0]; if (selected) { setTeamId(selected.id); setWorkflowId(selected.workflowId); } }).catch((failure) => setError(failure instanceof Error ? failure.message : "Teams could not be loaded.")); }, [teamId]);

  const load = useCallback(async () => {
    if (!teamId) return;
    setError(null);
    try {
      const [nextBoard, nextMetrics] = await Promise.all([
        api<BoardData>(`/api/v1/teams/${teamId}/kanban-board`), api<MetricData>(`/api/v1/teams/${teamId}/flow-metrics`),
      ]);
      setBoard(nextBoard); setMetrics(nextMetrics);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Flow data could not be loaded."); }
  }, [teamId]);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  const preserveView = (nextTeam: string, nextTab: typeof tab) => { const query = new URLSearchParams(searchParams); query.set("team", nextTeam); query.set("view", nextTab); router.replace(`?${query.toString()}`, { scroll: false }); };

  const transition = async (issue: BoardIssue, toStateId: string, override?: { limitIds: string[]; reason: string }) => {
    if (!board || issue.stateId === toStateId) return;
    if (!issue.allowedStateIds.includes(toStateId)) { announce("That workflow transition is unavailable."); return; }
    const original = board;
    setBoard(moveIssue(board, issue.id, toStateId));
    try {
      const result = await api<TransitionResponse>(`/api/v1/issues/${issue.id}/transition`, { method: "POST", body: JSON.stringify({ toStateId, expectedVersion: issue.version, override }) });
      setBoard(reconcileTransitionBoard(original, result));
      setMetrics((current) => current ? reconcileTransitionMetrics(current, result.flowMetricDelta) : current);
      announce(override ? `${issue.identifier} moved with an audited WIP override.` : `${issue.identifier} moved successfully.`); setOverrideDialog(null);
    } catch (failure) {
      setBoard(original);
      const message = failure instanceof Error ? failure.message : "The move was rolled back.";
      if (board.permissions.canOverrideWip && failure && typeof failure === "object" && "code" in failure && failure.code === "WIP_LIMIT_EXCEEDED") {
        const details = "details" in failure ? failure.details as { limits?: Limit[] } : undefined;
        setOverrideDialog({ issue, toStateId, limits: details?.limits ?? board.limits.filter((limit) => limit.remaining === 0) });
      }
      announce(`${message} The board was restored.`); setError(message);
    }
  };

  const pullNext = async () => {
    setBusy(true);
    try { const result = await api<{ issue?: BoardIssue } | null>(`/api/v1/teams/${teamId}/replenishment/pull`, { method: "POST", body: "{}" }); announce(result ? "The next eligible item was pulled." : "No eligible replenishment item is available."); await load(); }
    catch (failure) { announce(failure instanceof Error ? failure.message : "The pull decision failed."); }
    finally { setBusy(false); }
  };

  return <div className="page page-wide kanban-flow-page">
    <div className="flow-hero">
      <div><div className="eyebrow">Persistent team workflow</div><h1>Kanban flow</h1><p>Manage demand, capacity, service expectations, and delivery evidence from one authoritative workflow.</p></div>
      <div className="flow-actions"><select className="field flow-team" value={teamId} onChange={(event) => { const selected = teams.find((team) => team.id === event.target.value); setTeamId(event.target.value); setWorkflowId(selected?.workflowId ?? ""); preserveView(event.target.value, tab); }} aria-label="Team workflow">{teams.map((team) => <option value={team.id} key={team.id}>{team.name}</option>)}</select><Button variant="secondary" size="sm" onClick={() => void load()}><RefreshCw size={13} /> Refresh</Button><Button size="sm" disabled={busy} onClick={() => void pullNext()}><Play size={13} /> Pull next</Button></div>
    </div>
    <div className="flow-tabs" role="tablist" aria-label="Kanban capabilities">{(["board", "analytics", "policy", "improvement"] as const).map((item) => <button role="tab" aria-selected={tab === item} className={tab === item ? "active" : ""} onClick={() => { setTab(item); preserveView(teamId, item); }} key={item}>{item === "improvement" ? "Reviews & experiments" : item}</button>)}</div>
    {error && <div className="flow-error" role="alert"><AlertTriangle size={15} />{error}</div>}
    {!board || !metrics ? <div className="flow-loading"><CircleGauge size={22} /> Loading authoritative flow data…</div> : <>
      {tab === "board" && <FlowBoard board={board} onTransition={transition} />}
      {tab === "analytics" && <FlowAnalytics metrics={metrics} teamId={teamId} />}
      {tab === "policy" && <PolicyPanel board={board} workflowId={workflowId} announce={announce} reload={load} />}
      {tab === "improvement" && <ImprovementPanel teamId={teamId} workflowId={workflowId} currentUserId={currentUserId} announce={announce} />}
    </>}
    {overrideDialog && <WipOverrideDialog state={overrideDialog} onClose={() => setOverrideDialog(null)} onConfirm={(reason) => void transition(overrideDialog.issue, overrideDialog.toStateId, { limitIds: overrideDialog.limits.map((limit) => limit.id), reason })} />}
    <div className="sr-only" aria-live="polite">{error ?? `Board updated ${board?.generatedAt ?? ""}`}</div>
  </div>;
}

function WipOverrideDialog({ state, onClose, onConfirm }: { state: OverrideDialogState; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState("");
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><section className="modal override-modal" role="dialog" aria-modal="true" aria-labelledby="override-title"><header className="modal-header"><AlertTriangle size={17} color="#b42318" /><h2 id="override-title">Authorize WIP limit override</h2></header><div className="modal-body"><p className="override-warning">Moving <strong>{state.issue.identifier}</strong> exceeds every listed control. The reason and affected limits will be retained in issue activity and the immutable audit trail.</p><div className="override-limits">{state.limits.map((limit) => <div key={limit.id}><span><strong>{limit.name}</strong><small>{limit.scope.replace("_", " ")}</small></span><span>{limit.currentItems} / {limit.maxItems}</span><span>Projected {limit.currentItems + 1} / {limit.maxItems}</span></div>)}</div><label htmlFor="override-reason">Required business reason</label><textarea id="override-reason" className="field" rows={4} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain why exceeding this control is the safest delivery decision…" autoFocus /></div><footer className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!reason.trim()} onClick={() => onConfirm(reason.trim())}>Confirm audited override</Button></footer></section></div>;
}

function moveIssue(board: BoardData, issueId: string, toStateId: string): BoardData {
  let moved: BoardIssue | undefined;
  const columns = board.columns.map((column) => ({ ...column, items: column.items.filter((issue) => { if (issue.id === issueId) { moved = { ...issue, stateId: toStateId }; return false; } return true; }) }));
  return { ...board, columns: columns.map((column) => column.state.id === toStateId && moved ? { ...column, items: [...column.items, moved] } : column) };
}

export function reconcileTransitionBoard(board: BoardData, result: TransitionResponse): BoardData {
  const moved = moveIssue(board, result.issue.id, result.issue.stateId);
  return { ...moved, limits: result.capacity?.limits ?? moved.limits, columns: moved.columns.map((column) => ({ ...column, items: column.items.map((issue) => issue.id === result.issue.id ? { ...issue, ...result.issue } : issue) })) };
}

export function reconcileTransitionMetrics(metrics: MetricData, delta?: FlowMetricDelta): MetricData {
  if (!delta) return metrics;
  return { ...metrics, metrics: { ...metrics.metrics, wip: Math.max(0, metrics.metrics.wip + delta.wip), throughput: Math.max(0, metrics.metrics.throughput + delta.throughput) } };
}

function FlowBoard({ board, onTransition }: { board: BoardData; onTransition: (issue: BoardIssue, toStateId: string) => Promise<void> }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor));
  const issues = useMemo(() => new Map(board.columns.flatMap((column) => column.items.map((issue) => [issue.id, issue]))), [board]);
  const onDragEnd = (event: DragEndEvent) => { const issue = issues.get(String(event.active.id)); const target = event.over?.id ? String(event.over.id).replace("state:", "") : undefined; if (issue && target) void onTransition(issue, target); };
  return <>
    <div className="capacity-strip">
      <div><ShieldCheck size={15} /><strong>Policy v{board.policy.version}</strong><span className={`policy-mode ${board.policy.status}`}>{board.policy.status}</span></div>
      <div><TimerReset size={15} /><strong>{board.policy.sle.probability}% in {duration(board.policy.sle.targetSeconds)}</strong><span>service level expectation</span></div>
      <div><CalendarClock size={15} /><strong>{duration(board.oldestItemSeconds)}</strong><span>oldest active item</span></div>
    </div>
    <div className="limit-banners">{board.limits.filter((limit) => limit.scope !== "state").map((limit) => <div className={`limit-banner ${limit.violated ? "violated" : limit.remaining === 0 ? "full" : ""}`} key={limit.id}><span>{limit.name}</span><strong>{limit.currentItems} / {limit.maxItems}</strong><small>{limit.observing ? "observing" : `${limit.remaining} slots`}</small></div>)}</div>
    <DndContext sensors={sensors} onDragEnd={onDragEnd}><div className="flow-board" aria-label="WIP-aware Kanban board">{board.columns.map((column) => <FlowColumn key={column.state.id} column={column} limits={board.limits} />)}</div></DndContext>
  </>;
}

function FlowColumn({ column, limits }: { column: BoardData["columns"][number]; limits: Limit[] }) {
  const direct = limits.find((limit) => limit.scope === "state" && limit.stateIds.includes(column.state.id));
  const full = Boolean(direct && direct.remaining === 0);
  const { setNodeRef, isOver } = useDroppable({ id: `state:${column.state.id}`, disabled: full });
  return <section ref={setNodeRef} className={`flow-column ${isOver ? "drop-target" : ""} ${full ? "at-limit" : ""}`} aria-label={`${column.state.name}: ${column.items.length}${direct ? ` of ${direct.maxItems}` : ""} items`}>
    <header><span className="flow-state-dot" style={{ background: column.state.color }} /><strong>{column.state.name}</strong><span className="flow-count">{column.items.length}{direct ? ` / ${direct.maxItems}` : ""}</span>{full && <span className="capacity-pill" title="Moving new work into this state requires capacity.">Full</span>}</header>
    <div className="flow-column-body">{column.items.map((issue) => <FlowCard key={issue.id} issue={issue} />)}{!column.items.length && <div className="empty-drop">Drop eligible work here</div>}</div>
  </section>;
}

function FlowCard({ issue }: { issue: BoardIssue }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: issue.id, data: issue });
  return <article ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? .55 : 1 }} className={`flow-card service-${issue.classOfService} sle-${issue.sle.status}`} {...attributes} {...listeners} tabIndex={0}>
    <div className="flow-card-meta"><span>{issue.identifier}</span><span className="service-chip">{issue.classOfService.replace("_", " ")}</span><GripVertical size={13} /></div>
    <h3>{issue.title}</h3>
    <div className="flow-card-footer"><span className={`sle-indicator ${issue.sle.status}`}><span />{issue.sle.status === "unavailable" ? "Pre-commitment" : `${duration(issue.sle.ageSeconds)} · ${Math.round((issue.sle.progress ?? 0) * 100)}% SLE`}</span>{issue.fixedDateRisk && <span className="blocked-chip"><CalendarClock size={11} />Start risk</span>}{issue.blockedFromStateId && <span className="blocked-chip"><AlertTriangle size={11} />Blocked</span>}</div>
  </article>;
}

function FlowAnalytics({ metrics, teamId }: { metrics: MetricData; teamId: string }) {
  const cycleDays = metrics.metrics.cycleTimesSeconds.map((value) => value / 86_400);
  const points = cycleDays;
  const daily = metrics.metrics.daily;
  const throughputBuckets = daily.map((day) => day.deliveries);
  const wipHistory = daily.map((day) => day.wip);
  const arrivals = daily.map((day) => day.arrivals);
  const departures = daily.map((day) => day.deliveries);
  const blockerBuckets = daily.map((day) => Math.round(day.blockedSeconds / 3_600));
  return <div className="flow-analytics">
    <div className="metric-grid flow-metrics">
      <FlowMetric label="Current WIP" value={metrics.metrics.wip} comparison={`${metrics.previous.wip} previous`} definition={metrics.definitions.wip} />
      <FlowMetric label="Throughput" value={metrics.metrics.throughput} comparison={`${metrics.previous.throughput} previous`} definition={metrics.definitions.throughput} />
      <FlowMetric label="Oldest age" value={duration(Math.max(0, ...metrics.metrics.workItemAgesSeconds))} comparison="elapsed calendar time" definition={metrics.definitions.age} />
      <FlowMetric label="P85 cycle time" value={duration(metrics.metrics.percentiles.p85 ?? 0)} comparison={`${Math.round((metrics.metrics.flowEfficiency ?? 0) * 100)}% flow efficiency`} definition={metrics.definitions.cycleTime} />
    </div>
    <div className="analytics-grid">
      <section className="flow-chart"><header><div><h2>Cycle-time scatterplot</h2><p>Delivered flow runs with percentile references</p></div><a className="chart-download" href={`/api/v1/teams/${encodeURIComponent(teamId)}/flow-metrics/export`}><Download size={13} /> CSV</a></header><Scatterplot points={points} p85={(metrics.metrics.percentiles.p85 ?? 8 * 86_400) / 86_400} /><table><caption className="sr-only">Cycle time data table</caption><thead><tr><th>Observation</th><th>Cycle time</th></tr></thead><tbody>{points.slice(0, 6).map((value, index) => <tr key={index}><td>Delivery {index + 1}</td><td>{value.toFixed(1)} days</td></tr>)}</tbody></table></section>
      <section className="flow-chart"><header><div><h2>Aging WIP</h2><p>Active items relative to the service level</p></div></header><div className="aging-bars">{metrics.metrics.workItemAgesSeconds.length ? metrics.metrics.workItemAgesSeconds.map((value, index) => <div key={index}><span>Item {index + 1}</span><div><i style={{ width: `${Math.min(100, value / (8 * 86_400) * 100)}%` }} /></div><strong>{duration(value)}</strong></div>) : <p className="empty-chart">No exact active history is available for this filtered team.</p>}</div></section>
    </div>
    <div className="flow-chart-grid">
      <CumulativeFlowChart points={metrics.metrics.cumulativeFlow} />
      <MiniFlowChart title="Throughput run" description="Exact delivered flow runs per reporting bucket." values={throughputBuckets} labels={daily.map((day) => day.date)} />
      <MiniFlowChart title="Cycle-time distribution" description="Frequency distribution of exact delivery cycle times." values={points.map((value) => Math.round(value))} />
      <MiniFlowChart title="Arrival vs departure" description="Persisted demand arrivals compared with delivered flow runs." values={arrivals} comparison={departures} labels={daily.map((day) => day.date)} />
      <MiniFlowChart title="WIP history and controls" description="End-of-day WIP with the configured control reference." values={wipHistory} labels={daily.map((day) => day.date)} reference={Math.max(1, metrics.metrics.wip)} />
      <MiniFlowChart title="Blocker analysis" description="Blocker frequency and accumulated duration by reporting bucket." values={blockerBuckets} labels={daily.map((day) => day.date)} />
    </div>
    <div className="quality-note"><CheckCircle2 size={14} />Data quality: {metrics.metrics.dataQuality.exact} exact, {metrics.metrics.dataQuality.estimated} estimated, {metrics.metrics.dataQuality.unavailable} unavailable records. Estimated history is excluded from cycle-time percentiles and forecasts.</div>
  </div>;
}

function CumulativeFlowChart({ points }: { points: CumulativeFlowMetric[] }) {
  const stateIds = [...new Set(points.flatMap((point) => point.states.map((state) => state.stateId)))].sort();
  const colors = ["#5c5ce2", "#0d9488", "#e09b20", "#d64e43", "#8b5cf6", "#16845b", "#64748b"];
  const max = Math.max(1, ...points.map((point) => point.totalWip));
  const series = (stateIndex: number) => points.map((point) => stateIds.slice(0, stateIndex + 1).reduce((sum, stateId) => sum + (point.states.find((state) => state.stateId === stateId)?.wip ?? 0), 0));
  const rawSeries = (stateId: string) => points.map((point) => point.states.find((state) => state.stateId === stateId)?.wip ?? 0);
  const coordinates = (values: number[]) => values.map((value, index) => `${12 + index * (276 / Math.max(1, values.length - 1))},${105 - value / max * 82}`).join(" ");
  return <section className="mini-flow-chart"><header><h3>Cumulative flow</h3><p>Persisted end-of-day WIP stacked by workflow state.</p></header>{!points.length ? <p className="empty-chart">No persisted state history is available for this filtered team.</p> : <><div className="cfd-legend">{stateIds.map((stateId, index) => <span key={stateId}><i style={{ background: colors[index % colors.length] }} />{stateId}</span>)}</div><svg viewBox="0 0 300 120" role="img" aria-labelledby="cfd-title cfd-description"><title id="cfd-title">Cumulative flow by workflow state</title><desc id="cfd-description">Stacked bands show persisted end-of-day work in each workflow state. The accompanying table exposes exact values.</desc>{stateIds.map((stateId, index) => { const upper = series(index); const lower = index ? series(index - 1) : upper.map(() => 0); return <g key={stateId}><polygon points={`${coordinates(upper)} ${coordinates([...lower].reverse())}`} style={{ fill: colors[index % colors.length], opacity: .2 }} /><polyline points={coordinates(upper)} style={{ stroke: colors[index % colors.length] }} />{index === 0 && <polyline points={coordinates(lower)} style={{ stroke: colors[index % colors.length] }} />}</g>; })}</svg><table><caption>Tabular cumulative flow by state</caption><thead><tr><th>Date</th>{stateIds.map((stateId) => <th key={stateId}>{stateId}</th>)}<th>Total WIP</th></tr></thead><tbody>{points.map((point, pointIndex) => <tr key={point.date}><th>{point.date}</th>{stateIds.map((stateId) => <td key={stateId}>{rawSeries(stateId)[pointIndex]}</td>)}<td>{point.totalWip}</td></tr>)}</tbody></table></>}</section>;
}

function FlowMetric({ label, value, comparison, definition }: { label: string; value: string | number; comparison: string; definition: string }) { return <article className="metric-card" title={definition}><div className="metric-label"><BarChart3 size={14} />{label}</div><div className="metric-value">{value}</div><div className="metric-foot">{comparison}</div></article>; }
function Scatterplot({ points, p85 }: { points: number[]; p85: number }) { if (!points.length) return <p className="empty-chart">No exact delivery history is available for this filtered team.</p>; const max = Math.max(8, p85, ...points); return <svg viewBox="0 0 640 220" role="img" aria-labelledby="scatter-title scatter-description"><title id="scatter-title">Cycle-time scatterplot</title><desc id="scatter-description">Each point represents a delivered issue. The line marks the 85th percentile.</desc><line x1="42" y1={190 - p85 / max * 150} x2="620" y2={190 - p85 / max * 150} className="percentile-line" /><text x="545" y={184 - p85 / max * 150}>P85 {p85.toFixed(1)}d</text>{points.map((value, index) => <circle tabIndex={0} aria-label={`Delivery ${index + 1}: ${value.toFixed(1)} days`} key={index} cx={55 + index * (550 / Math.max(1, points.length - 1))} cy={190 - value / max * 150} r="5" />)}<line x1="42" y1="190" x2="620" y2="190" /><line x1="42" y1="25" x2="42" y2="190" /></svg>; }
function MiniFlowChart({ title, description, values, comparison, labels, reference }: { title: string; description: string; values: number[]; comparison?: number[]; labels?: string[]; reference?: number }) { const identifier = title.toLowerCase().replace(/[^a-z]+/g, "-"); const max = Math.max(1, reference ?? 0, ...values, ...(comparison ?? [])); const points = (series: number[]) => series.map((value, index) => `${12 + index * (276 / Math.max(1, series.length - 1))},${105 - value / max * 82}`).join(" "); return <section className="mini-flow-chart"><header><h3>{title}</h3><p>{description}</p></header>{!values.length ? <p className="empty-chart">No persisted daily history is available for this filtered team.</p> : <><svg viewBox="0 0 300 120" role="img" aria-labelledby={`${identifier}-title ${identifier}-description`}><title id={`${identifier}-title`}>{title}</title><desc id={`${identifier}-description`}>{description}</desc>{reference !== undefined && <line x1="10" x2="290" y1={105 - reference / max * 82} y2={105 - reference / max * 82} className="reference-line" />}<polyline points={points(values)} />{comparison && <polyline points={points(comparison)} className="comparison-line" />}{values.map((value, index) => <circle tabIndex={0} aria-label={`${labels?.[index] ?? `Observation ${index + 1}`}: ${value}`} key={index} cx={12 + index * (276 / Math.max(1, values.length - 1))} cy={105 - value / max * 82} r="3" />)}</svg><table><caption>Tabular {title.toLowerCase()}</caption><tbody>{values.map((value, index) => <tr key={index}><th>{labels?.[index] ?? `Observation ${index + 1}`}</th><td>{value}</td>{comparison && <td>{comparison[index] ?? 0}</td>}</tr>)}</tbody></table></>}</section>; }

function PolicyPanel({ board, workflowId, announce, reload }: { board: BoardData; workflowId: string; announce: (message: string) => void; reload: () => Promise<void> }) {
  const [editorOpen, setEditorOpen] = useState(false);
  const activate = async () => { try { await api(`/api/v1/workflows/${workflowId}/kanban-policies/${board.policy.id}/activate-enforcement`, { method: "POST", body: "{}" }); announce("Hard WIP enforcement activated and audited."); await reload(); } catch (failure) { announce(failure instanceof Error ? failure.message : "Policy activation failed."); } };
  return <><div className="policy-layout"><section className="policy-summary"><div className="policy-title"><div><div className="eyebrow">Definition of Workflow</div><h2>Product Development · version {board.policy.version}</h2><p>Published policy content is immutable. Configuration changes create a new draft version.</p></div><div className="policy-title-actions"><span className={`policy-mode ${board.policy.status}`}>{board.policy.status}</span>{board.permissions.canManagePolicy && <Button variant="secondary" size="sm" onClick={() => setEditorOpen(true)}><Settings2 size={13} /> New draft</Button>}</div></div><div className="policy-points"><div><span>Commitment point</span><strong>{board.columns.find((column) => column.state.id === board.policy.commitmentStateId)?.state.name}</strong></div><div><span>Delivery point</span><strong>{board.columns.find((column) => column.state.id === board.policy.deliveryStateId)?.state.name}</strong></div><div><span>Default SLE</span><strong>{board.policy.sle.probability}% within {duration(board.policy.sle.targetSeconds)}</strong></div></div><h3>Controlled capacity</h3><div className="policy-limit-list">{board.limits.map((limit) => <div key={limit.id}><span><strong>{limit.name}</strong><small>{limit.scope.replace("_", " ")} · advisory P85 {limit.recommendedMaxItems ?? limit.maxItems}</small></span><span>{limit.currentItems} / {limit.maxItems}</span></div>)}</div>{board.policy.status === "observing" && board.permissions.canManagePolicy && <div className="activation-panel"><AlertTriangle size={17} /><div><strong>Observation mode records capacity violations.</strong><p>Activation converts warnings into transactional entry controls. Existing over-limit work can continue moving out.</p></div><Button size="sm" onClick={() => void activate()}>Activate enforcement</Button></div>}</section><aside className="policy-aside"><Settings2 size={18} /><h3>Governed classes of service</h3>{[["Standard", "Queue-ranked service"], ["Fixed Date", "Due date required"], ["Expedite", "Manager-controlled · limit 1"], ["Intangible", "Improvement work"]].map(([name, text]) => <div className="class-policy" key={name}><span className={`class-dot ${name.toLowerCase().replace(" ", "-")}`} /><div><strong>{name}</strong><span>{text}</span></div></div>)}</aside></div>{editorOpen && <PolicyEditorDialog workflowId={workflowId} onClose={() => setEditorOpen(false)} announce={announce} reload={reload} />}</>;
}

function PolicyEditorDialog({ workflowId, onClose, announce, reload }: { workflowId: string; onClose: () => void; announce: (message: string) => void; reload: () => Promise<void> }) {
  const [policy, setPolicy] = useState<FullPolicy | null>(null); const [draftId, setDraftId] = useState<string | null>(null); const [saving, setSaving] = useState(false);
  useEffect(() => { let active = true; void api<FullPolicy>(`/api/v1/workflows/${workflowId}/kanban-policy`).then((value) => active && setPolicy(value)); return () => { active = false; }; }, [workflowId]);
  const save = async () => { if (!policy) return; setSaving(true); try { const draft = await api<{ id: string }>(`/api/v1/workflows/${workflowId}/kanban-policies`, { method: "POST", body: JSON.stringify({ unitOfValueName: policy.unitOfValueName, unitOfValueDescription: policy.unitOfValueDescription, workingAgreement: policy.workingAgreement, commitmentStateId: policy.commitmentStateId, deliveryStateId: policy.deliveryStateId, statePolicies: policy.statePolicies, limits: policy.limits.map((limit) => ({ ...limit, id: crypto.randomUUID() })), serviceLevels: policy.serviceLevels.map((sle) => ({ ...sle, id: crypto.randomUUID() })), classPolicies: policy.classPolicies }) }); setDraftId(draft.id); announce("A new immutable policy version was saved as a draft."); } catch (failure) { announce(failure instanceof Error ? failure.message : "Policy draft failed."); } finally { setSaving(false); } };
  const publish = async () => { if (!draftId) return; try { await api(`/api/v1/workflows/${workflowId}/kanban-policies/${draftId}/publish`, { method: "POST", body: "{}" }); announce("Policy published into observation mode."); await reload(); onClose(); } catch (failure) { announce(failure instanceof Error ? failure.message : "Policy publication failed."); } };
  const updateState = (stateId: string, field: string, value: string) => setPolicy((current) => current ? { ...current, statePolicies: current.statePolicies.map((state) => state.stateId === stateId ? { ...state, [field]: value } : state) } : current);
  return <div className="overlay policy-editor-overlay"><section className="modal policy-editor" role="dialog" aria-modal="true" aria-labelledby="policy-editor-title"><header className="modal-header"><Settings2 size={17} /><h2 id="policy-editor-title">New Definition of Workflow version</h2></header>{!policy ? <div className="modal-body">Loading active policy…</div> : <div className="policy-editor-body"><div className="policy-editor-grid"><label>Unit of value<input className="field" value={policy.unitOfValueName} onChange={(event) => setPolicy({ ...policy, unitOfValueName: event.target.value })} /></label><label>Commitment point<select className="field" value={policy.commitmentStateId} onChange={(event) => setPolicy({ ...policy, commitmentStateId: event.target.value })}>{policy.states.map((state) => <option value={state.id} key={state.id}>{state.name}</option>)}</select></label><label>Delivery point<select className="field" value={policy.deliveryStateId} onChange={(event) => setPolicy({ ...policy, deliveryStateId: event.target.value })}>{policy.states.map((state) => <option value={state.id} key={state.id}>{state.name}</option>)}</select></label></div><label>Working agreement<textarea className="field" rows={3} value={policy.workingAgreement} onChange={(event) => setPolicy({ ...policy, workingAgreement: event.target.value })} /></label><h3>State policies</h3><div className="state-policy-editor">{policy.statePolicies.map((statePolicy) => <div key={statePolicy.stateId}><strong>{policy.states.find((state) => state.id === statePolicy.stateId)?.name}</strong><select className="field" value={statePolicy.flowKind} onChange={(event) => updateState(statePolicy.stateId, "flowKind", event.target.value)}><option value="queue">Queue</option><option value="active">Active</option><option value="finished">Finished</option></select><input className="field" aria-label={`${statePolicy.stateId} entry policy`} value={statePolicy.entryPolicy} onChange={(event) => updateState(statePolicy.stateId, "entryPolicy", event.target.value)} placeholder="Entry policy" /><input className="field" aria-label={`${statePolicy.stateId} exit policy`} value={statePolicy.exitPolicy} onChange={(event) => updateState(statePolicy.stateId, "exitPolicy", event.target.value)} placeholder="Exit policy" /></div>)}</div><h3>WIP controls and SLE</h3><div className="limit-editor">{policy.limits.map((limit, index) => <label key={limit.id}>{limit.name}<input className="field" type="number" min="1" value={limit.maxItems} onChange={(event) => setPolicy({ ...policy, limits: policy.limits.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, maxItems: Number(event.target.value) } : candidate) })} /></label>)}<label>Default SLE days<input className="field" type="number" min="1" value={Math.round((policy.serviceLevels.find((sle) => !sle.classOfService)?.targetSeconds ?? 691200) / 86400)} onChange={(event) => setPolicy({ ...policy, serviceLevels: policy.serviceLevels.map((sle) => !sle.classOfService ? { ...sle, targetSeconds: Number(event.target.value) * 86400 } : sle) })} /></label></div></div>}<footer className="modal-footer"><Button variant="ghost" onClick={onClose}>Cancel</Button>{draftId ? <Button onClick={() => void publish()}>Publish to observation</Button> : <Button disabled={!policy || saving} onClick={() => void save()}>Save draft version</Button>}</footer></section></div>;
}

type ImprovementCadence = { id: string; type: string; name: string; frequency: string; nextReviewAt: string; teamId?: string | null; workflowId?: string | null };
type ImprovementDecision = { id: string; text?: string; summary?: string; ownerId: string; dueAt?: string | null; completedAt?: string | null };
type ImprovementReview = { id: string; title: string; scheduledAt: string; status: "scheduled" | "active" | "completed"; startedAt?: string | null; completedAt?: string | null; snapshot?: { frozenAt?: string } | null; decisions?: ImprovementDecision[] };
type ImprovementExperiment = { id: string; workflowId: string; title: string; problemStatement: string; hypothesis: string; status: string; reviewDate: string };
type DemandCapability = { arrivals: number; deliveries: number; cancellations: number; abandoned: number; risk: string };
type ReplenishmentRecord = { id: string; issueId: string; decision: string; rank?: number | null; reason?: string | null; actorId: string; decidedAt: string };

function ImprovementPanel({ teamId, workflowId, currentUserId, announce }: { teamId: string; workflowId: string; currentUserId: string; announce: (message: string) => void }) {
  const [forecast, setForecast] = useState<Record<string, string | number> | null>(null);
  const [forecastJobId, setForecastJobId] = useState<string | null>(null);
  const [forecastStatus, setForecastStatus] = useState<"idle" | "queued" | "processing">("idle");
  const [cadences, setCadences] = useState<ImprovementCadence[]>([]);
  const [reviews, setReviews] = useState<ImprovementReview[]>([]);
  const [experiments, setExperiments] = useState<ImprovementExperiment[]>([]);
  const [replenishment, setReplenishment] = useState<ReplenishmentRecord[]>([]);
  const [demand, setDemand] = useState<DemandCapability | null>(null);
  const [cadenceOpen, setCadenceOpen] = useState(false);
  const [experimentOpen, setExperimentOpen] = useState(false);
  const [cadenceTitle, setCadenceTitle] = useState("Team Kanban meeting");
  const [cadenceDate, setCadenceDate] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
  const [cadenceSlackChannel, setCadenceSlackChannel] = useState("");
  const [decisionText, setDecisionText] = useState("");
  const [decisionDueAt, setDecisionDueAt] = useState("");
  const [experimentTitle, setExperimentTitle] = useState("");
  const [experimentProblem, setExperimentProblem] = useState("");
  const [experimentHypothesis, setExperimentHypothesis] = useState("");
  const [experimentReviewDate, setExperimentReviewDate] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 16));
  const [loading, setLoading] = useState(true);

  const loadImprovementData = useCallback(async () => {
    setLoading(true);
    try {
      const [nextCadences, nextReviews, nextExperiments, nextDemand, nextReplenishment] = await Promise.all([
        api<ImprovementCadence[]>("/api/v1/kanban/cadences"),
        api<ImprovementReview[]>("/api/v1/kanban/reviews"),
        api<ImprovementExperiment[]>("/api/v1/kanban/experiments"),
        api<DemandCapability>("/api/v1/kanban/demand-capability"),
        api<ReplenishmentRecord[]>(`/api/v1/teams/${teamId}/replenishment/decisions`),
      ]);
      setCadences(nextCadences.filter((cadence) => !cadence.teamId || cadence.teamId === teamId));
      setReviews(nextReviews);
      setExperiments(nextExperiments.filter((experiment) => !workflowId || experiment.workflowId === workflowId));
      setDemand(nextDemand);
      setReplenishment(nextReplenishment);
    } catch (failure) {
      announce(failure instanceof Error ? failure.message : "Review data could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [announce, teamId, workflowId]);

  useEffect(() => { const timer = window.setTimeout(() => void loadImprovementData(), 0); return () => window.clearTimeout(timer); }, [loadImprovementData]);

  useEffect(() => {
    if (!forecastJobId) return;
    let active = true;
    const poll = async () => {
      try {
        const job = await api<{ status: string; result?: { percentiles?: Record<string, string | number> } | null; errorMessage?: string | null }>(`/api/v1/kanban/forecasts/${forecastJobId}`);
        if (!active) return;
        if (job.status === "completed" && job.result?.percentiles) { setForecast(job.result.percentiles); setForecastJobId(null); setForecastStatus("idle"); announce("Forecast completed from the worker and persisted in the forecast cache."); }
        else if (job.status === "failed" || job.status === "dead_letter") { setForecastJobId(null); setForecastStatus("idle"); announce(job.errorMessage ?? "Forecast execution failed."); }
        else setForecastStatus("processing");
      } catch (failure) { if (active) { setForecastJobId(null); setForecastStatus("idle"); announce(failure instanceof Error ? failure.message : "Forecast status could not be loaded."); } }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [announce, forecastJobId]);

  const runForecast = async () => {
    try {
      setForecastStatus("processing");
      const result = await api<{ status: "completed" | "queued"; jobId?: string; percentiles?: Record<string, string | number> }>("/api/v1/kanban/forecasts", { method: "POST", body: JSON.stringify({ teamId, workflowId, mode: "date_for_items", itemCount: 20, historyDays: 90, simulations: 10_000, seed: 42 }) });
      if (result.status === "queued" && result.jobId) { setForecastJobId(result.jobId); setForecastStatus("queued"); announce("Forecast queued for the worker; this panel will update when it is ready."); return; }
      setForecast(result.percentiles ?? null); setForecastStatus("idle"); announce("Forecast computed from 90 days of exact throughput.");
    } catch (failure) { setForecastStatus("idle"); announce(failure instanceof Error ? failure.message : "Forecast failed."); }
  };

  const createCadence = async () => {
    try {
      await api("/api/v1/kanban/cadences", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ type: "team_kanban", title: cadenceTitle.trim(), teamId, workflowId, frequency: "weekly", nextReviewAt: new Date(cadenceDate).toISOString(), requiredMetrics: ["wip", "throughput", "cycle_time"], agenda: ["Review aging WIP", "Inspect blockers", "Agree improvement experiments"], facilitatorId: currentUserId, participants: [currentUserId], slackChannelId: cadenceSlackChannel.trim() || undefined, reminderLeadSeconds: 3_600 }) });
      setCadenceOpen(false); await loadImprovementData(); announce("Cadence saved. Future reviews will use its persisted agenda and metric requirements.");
    } catch (failure) { announce(failure instanceof Error ? failure.message : "Cadence creation failed."); }
  };

  const createReview = async () => {
    const cadence = cadences[0];
    if (!cadence) { setCadenceOpen(true); announce("Create a cadence before scheduling a review."); return; }
    try {
      await api("/api/v1/kanban/reviews", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ cadenceId: cadence.id, title: cadence.name, scheduledAt: new Date(Date.now() + 86_400_000).toISOString() }) });
      await loadImprovementData(); announce("Review scheduled from the selected persisted cadence.");
    } catch (failure) { announce(failure instanceof Error ? failure.message : "Review creation failed."); }
  };

  const startReview = async (review: ImprovementReview) => {
    try { await api(`/api/v1/kanban/reviews/${review.id}`, { method: "PATCH", body: JSON.stringify({ teamId }) }); await loadImprovementData(); announce("Review started and its metric snapshot was frozen."); }
    catch (failure) { announce(failure instanceof Error ? failure.message : "Review could not start."); }
  };
  const completeReview = async (review: ImprovementReview) => {
    try { await api(`/api/v1/kanban/reviews/${review.id}/complete`, { method: "POST", body: "{}" }); await loadImprovementData(); announce("Review completed and retained for follow-up."); }
    catch (failure) { announce(failure instanceof Error ? failure.message : "Review could not be completed."); }
  };

  const activeReview = reviews.find((review) => review.status === "active");
  const createDecision = async () => {
    if (!activeReview || !decisionText.trim()) return;
    try {
      await api(`/api/v1/kanban/reviews/${activeReview.id}/decisions`, {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          text: decisionText.trim(),
          ownerId: currentUserId,
          dueAt: decisionDueAt ? new Date(decisionDueAt).toISOString() : undefined,
          links: [],
        }),
      });
      setDecisionText("");
      setDecisionDueAt("");
      await loadImprovementData();
      announce("Review decision recorded with an owner and follow-up state.");
    } catch (failure) {
      announce(failure instanceof Error ? failure.message : "Review decision could not be recorded.");
    }
  };
  const setDecisionCompleted = async (reviewId: string, decision: ImprovementDecision, completed: boolean) => {
    try {
      await api(`/api/v1/kanban/reviews/${reviewId}/decisions/${decision.id}`, {
        method: "PATCH",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ completed }),
      });
      await loadImprovementData();
      announce(completed ? "Follow-up marked complete." : "Follow-up reopened.");
    } catch (failure) {
      announce(failure instanceof Error ? failure.message : "Follow-up state could not be changed.");
    }
  };

  const createExperiment = async () => {
    if (!experimentTitle.trim() || !experimentProblem.trim() || !experimentHypothesis.trim()) return;
    try {
      await api("/api/v1/kanban/experiments", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ workflowId, title: experimentTitle.trim(), problem: experimentProblem.trim(), hypothesis: experimentHypothesis.trim(), baseline: { throughput: demand?.deliveries ?? 0 }, target: { throughput: (demand?.deliveries ?? 0) + 1 }, ownerId: currentUserId, reviewAt: new Date(experimentReviewDate).toISOString() }) });
      setExperimentOpen(false); setExperimentTitle(""); setExperimentProblem(""); setExperimentHypothesis(""); await loadImprovementData(); announce("Experiment opened with a persisted baseline, target, owner, and review date.");
    } catch (failure) { announce(failure instanceof Error ? failure.message : "Experiment creation failed."); }
  };

  const reviewStatus = (review: ImprovementReview) => review.status === "scheduled" ? <Button variant="ghost" size="sm" onClick={() => void startReview(review)}>Start</Button> : review.status === "active" ? <Button variant="ghost" size="sm" onClick={() => void completeReview(review)}>Complete</Button> : <span className="muted-status">Completed</span>;
  return <>
    <div className="improvement-grid">
      <section className="improvement-card" aria-labelledby="feedback-loops-title"><CalendarClock size={20} /><h2 id="feedback-loops-title">Feedback loops</h2><p>Persisted cadences freeze metric snapshots when a review starts and retain decisions, owners, and follow-ups.</p><div className="cadence-list">{loading ? <span>Loading persisted cadences…</span> : cadences.length ? cadences.slice(0, 3).map((cadence) => <div key={cadence.id}><CheckCircle2 size={13} />{cadence.name}<small>{cadence.frequency} · next {new Date(cadence.nextReviewAt).toLocaleDateString()}</small></div>) : <span>No cadence is configured for this team.</span>}</div><div className="improvement-actions"><Button size="sm" onClick={() => void createReview()}>Schedule next review</Button><Button variant="ghost" size="sm" onClick={() => setCadenceOpen(true)}>New cadence</Button></div><div className="review-list">{reviews.slice(0, 3).map((review) => <div key={review.id} style={{ alignItems: "start" }}><span><strong>{review.title}</strong><small>{new Date(review.scheduledAt).toLocaleString()} · {review.status}{review.snapshot?.frozenAt ? ` · snapshot ${new Date(review.snapshot.frozenAt).toLocaleString()}` : ""}</small>{review.decisions?.map((decision) => <span key={decision.id} style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 5 }}><button type="button" className="icon-button" aria-label={`${decision.completedAt ? "Reopen" : "Complete"} follow-up ${decision.text ?? decision.summary}`} onClick={() => void setDecisionCompleted(review.id, decision, !decision.completedAt)}><CheckCircle2 size={12} /></button><small style={{ textDecoration: decision.completedAt ? "line-through" : undefined }}>{decision.text ?? decision.summary} · owner {decision.ownerId}{decision.dueAt ? ` · due ${new Date(decision.dueAt).toLocaleDateString()}` : ""}</small></span>)}</span>{reviewStatus(review)}</div>)}</div>{activeReview && <div style={{ display: "grid", gap: 6, marginTop: 9 }}><label>Decision or follow-up<input className="field" value={decisionText} onChange={(event) => setDecisionText(event.target.value)} placeholder="Record the agreed action" /></label><div className="improvement-actions"><label>Due date<input className="field" type="datetime-local" value={decisionDueAt} onChange={(event) => setDecisionDueAt(event.target.value)} /></label><Button size="sm" onClick={() => void createDecision()} disabled={!decisionText.trim() || currentUserId === "current-user"}>Record decision</Button></div></div>}</section>
      <section className="improvement-card"><FlaskConical size={20} /><h2>Probabilistic forecast</h2><p>Bootstrap exact daily throughput with 10,000 deterministic simulations. Estimated history and cancellations are excluded.</p><div className="forecast-result">{forecast ? Object.entries(forecast).map(([key, value]) => <div key={key}><span>{key.toUpperCase()}</span><strong>{value}</strong></div>) : <span>{forecastStatus === "queued" ? "Forecast queued for the worker…" : forecastStatus === "processing" ? "Calculating forecast…" : "Forecast when 20 items will finish."}</span>}</div><Button variant="secondary" size="sm" disabled={forecastStatus !== "idle"} onClick={() => void runForecast()}>{forecastStatus === "queued" ? "Queued" : forecastStatus === "processing" ? "Calculating…" : "Run forecast"}</Button><div className="experiment-list"><div className="improvement-actions"><strong>Experiments</strong><Button variant="ghost" size="sm" onClick={() => setExperimentOpen(true)}>New</Button></div>{experiments.slice(0, 2).map((experiment) => <div key={experiment.id}><span><strong>{experiment.title}</strong><small>{experiment.status} · review {new Date(experiment.reviewDate).toLocaleDateString()}</small></span></div>)}</div></section>
      <section className="improvement-card" aria-labelledby="demand-capability-title"><CircleGauge size={20} /><h2 id="demand-capability-title">Demand and capability</h2><p>Workspace-level persisted counts expose demand pressure and the delivery capability currently available to the service network.</p>{demand ? <div className="signal-list"><span><strong>{demand.arrivals}</strong> arrivals</span><span><strong>{demand.deliveries}</strong> delivered flow runs</span><span><strong>{demand.cancellations}</strong> cancellations · <strong>{demand.abandoned}</strong> abandoned</span><span><i className={`signal ${demand.risk === "balanced" ? "normal" : "warning"}`} />{demand.risk === "balanced" ? "Demand is currently balanced" : "Demand exceeds delivered capability"}</span></div> : <span>Loading persisted demand and capability…</span>}<div className="experiment-list"><strong>Recent replenishment decisions</strong>{replenishment.length ? replenishment.slice(0, 4).map((record) => <div key={record.id}><span><strong>{record.decision.replaceAll("_", " ")}</strong><small>{record.issueId} · rank {record.rank ?? "—"} · {new Date(record.decidedAt).toLocaleString()}</small></span></div>) : <span>No replenishment decision has been recorded for this team.</span>}</div></section>
    </div>
    {cadenceOpen && <div className="overlay" role="presentation"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="cadence-title"><header className="modal-header"><CalendarClock size={17} /><h2 id="cadence-title">Create persisted cadence</h2></header><div className="modal-body"><label>Cadence name<input className="field" value={cadenceTitle} onChange={(event) => setCadenceTitle(event.target.value)} /></label><label>First review<input className="field" type="datetime-local" value={cadenceDate} onChange={(event) => setCadenceDate(event.target.value)} /></label><label>Slack reminder channel<input className="field" value={cadenceSlackChannel} onChange={(event) => setCadenceSlackChannel(event.target.value)} placeholder="C0123456789 (optional)" /></label><p className="form-hint">The current authenticated user will be recorded as facilitator and participant. Slack reminders are sent by the worker and retain a delivery receipt.</p></div><footer className="modal-footer"><Button variant="ghost" onClick={() => setCadenceOpen(false)}>Cancel</Button><Button disabled={!cadenceTitle.trim() || currentUserId === "current-user"} onClick={() => void createCadence()}>Save cadence</Button></footer></section></div>}
    {experimentOpen && <div className="overlay" role="presentation"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="experiment-title"><header className="modal-header"><FlaskConical size={17} /><h2 id="experiment-title">Open improvement experiment</h2></header><div className="modal-body"><label>Title<input className="field" value={experimentTitle} onChange={(event) => setExperimentTitle(event.target.value)} placeholder="Reduce aging in active work" /></label><label>Problem statement<textarea className="field" rows={2} value={experimentProblem} onChange={(event) => setExperimentProblem(event.target.value)} /></label><label>Hypothesis<textarea className="field" rows={2} value={experimentHypothesis} onChange={(event) => setExperimentHypothesis(event.target.value)} /></label><label>Review date<input className="field" type="datetime-local" value={experimentReviewDate} onChange={(event) => setExperimentReviewDate(event.target.value)} /></label></div><footer className="modal-footer"><Button variant="ghost" onClick={() => setExperimentOpen(false)}>Cancel</Button><Button disabled={!experimentTitle.trim() || !experimentProblem.trim() || !experimentHypothesis.trim() || currentUserId === "current-user"} onClick={() => void createExperiment()}>Open experiment</Button></footer></section></div>}
  </>;
}
