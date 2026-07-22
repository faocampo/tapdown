"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, FileText, Plus, RefreshCw, Send, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Report = { id: string; teamId?: string | null; audience: string; datasetVersion: string; status: string; redactionStatus: string; renderedUri?: string | null; renderedHash?: string | null; createdAt: string; sourceData: Record<string, unknown>; narrative?: unknown };
type Delivery = { id: string; channel: string; recipient: string; status: string; attempts: number; providerResponse?: unknown; createdAt: string; lastAttemptAt?: string | null };
type Audience = "executive" | "product_leadership" | "engineering_leadership" | "team";
type Dashboard = { blockedCount: number; completedCount: number; flow?: { wip: number; throughput: number; previousThroughput: number } };
function label(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function date(value?: string | null) { return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—"; }

export function ReportsView({ announce }: { announce: (message: string) => void }) {
  const [reports, setReports] = useState<Report[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [decisionReason, setDecisionReason] = useState("");
  const [recipient, setRecipient] = useState("");
  const [channel, setChannel] = useState<"slack" | "email">("slack");
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [audience, setAudience] = useState<Audience>("executive");
  const [creating, setCreating] = useState(false);
  const selected = reports.find((report) => report.id === selectedId) ?? null;

  const load = useCallback(async () => {
    const response = await fetch("/api/v1/reports", { cache: "no-store" });
    const body = await response.json() as { data?: Report[]; error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? "Reports could not be loaded.");
    const next = body.data ?? [];
    setReports(next);
    setSelectedId((current) => current && next.some((report) => report.id === current) ? current : next[0]?.id ?? null);
  }, []);
  const loadDeliveries = useCallback(async (reportId: string) => {
    const response = await fetch(`/api/v1/reports/${reportId}/deliveries`, { cache: "no-store" });
    const body = await response.json() as { data?: Delivery[]; error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? "Delivery history could not be loaded.");
    setDeliveries(body.data ?? []);
  }, []);

  useEffect(() => { let active = true; const timer = window.setTimeout(() => { void load().catch((error) => { if (active) announce(error instanceof Error ? error.message : "Reports could not be loaded."); }).finally(() => { if (active) setLoading(false); }); }, 0); return () => { active = false; window.clearTimeout(timer); }; }, [announce, load]);
  useEffect(() => { if (!selectedId) return; let active = true; const timer = window.setTimeout(() => { void loadDeliveries(selectedId).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Delivery history could not be loaded."); }); }, 0); return () => { active = false; window.clearTimeout(timer); }; }, [announce, loadDeliveries, selectedId]);

  const createSnapshot = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const [dashboardResponse, projectsResponse, initiativesResponse] = await Promise.all([fetch("/api/v1/dashboard", { cache: "no-store" }), fetch("/api/v1/projects", { cache: "no-store" }), fetch("/api/v1/initiatives", { cache: "no-store" })]);
      const dashboardBody = await dashboardResponse.json() as { data?: Dashboard; error?: { message?: string } };
      const projectsBody = await projectsResponse.json() as { data?: Array<{ id: string; name: string; state: string; health: string; progress: number; targetDate?: string }> };
      const initiativesBody = await initiativesResponse.json() as { data?: Array<{ id: string; name: string; state: string; progress: number; targetDate?: string }> };
      if (!dashboardResponse.ok || !projectsResponse.ok || !initiativesResponse.ok || !dashboardBody.data) throw new Error(dashboardBody.error?.message ?? "The current workspace snapshot could not be loaded.");
      const capturedAt = new Date().toISOString();
      const sourceData = { capturedAt, dashboard: dashboardBody.data, projects: (projectsBody.data ?? []).map((project) => ({ id: project.id, name: project.name, state: project.state, health: project.health, progress: project.progress, targetDate: project.targetDate })), initiatives: (initiativesBody.data ?? []).map((initiative) => ({ id: initiative.id, name: initiative.name, state: initiative.state, progress: initiative.progress, targetDate: initiative.targetDate })) };
      const response = await fetch("/api/v1/reports", { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ audience, datasetVersion: `workspace-${capturedAt.slice(0, 10)}-${capturedAt.slice(11, 19).replaceAll(":", "")}`, sourceData }) });
      const body = await response.json() as { data?: Report; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Report snapshot could not be created.");
      setCreateOpen(false);
      await load();
      setSelectedId(body.data.id);
      announce("Frozen report snapshot created from current workspace data.");
    } catch (error) { announce(error instanceof Error ? error.message : "Report snapshot could not be created."); }
    finally { setCreating(false); }
  };
  const decide = async (decision: "approved" | "rejected") => {
    if (!selected) return;
    if (!decisionReason.trim()) { announce("A decision reason is required."); return; }
    try { const response = await fetch(`/api/v1/reports/${selected.id}`, { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ decision, reason: decisionReason.trim() }) }); const body = await response.json() as { error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "Report decision failed."); setDecisionReason(""); announce(decision === "approved" ? "Report approved and redaction approved." : "Report rejected."); await load(); } catch (error) { announce(error instanceof Error ? error.message : "Report decision failed."); }
  };
  const deliver = async () => {
    if (!selected || !recipient.trim()) { announce("Enter a delivery recipient or channel."); return; }
    try { const response = await fetch(`/api/v1/reports/${selected.id}`, { method: "PATCH", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ channel, recipient: recipient.trim() }) }); const body = await response.json() as { error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "Report delivery could not be queued."); setRecipient(""); announce("Report delivery queued through the outbox."); await loadDeliveries(selected.id); } catch (error) { announce(error instanceof Error ? error.message : "Report delivery could not be queued."); }
  };
  const retry = async (delivery: Delivery) => { if (!selected) return; try { const response = await fetch(`/api/v1/reports/${selected.id}/deliveries/${delivery.id}/retry`, { method: "POST", headers: { "idempotency-key": crypto.randomUUID() } }); const body = await response.json() as { error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "Delivery retry failed."); announce("Delivery retry queued."); await loadDeliveries(selected.id); } catch (error) { announce(error instanceof Error ? error.message : "Delivery retry failed."); } };

  return <div><div className="page-header"><div className="page-heading"><div className="eyebrow">Stakeholder communication</div><h1>Reports</h1><p>Review frozen source snapshots, approve redaction, and track authorized delivery.</p></div><div className="header-actions"><Button variant="ghost" size="sm" onClick={() => void load()}><RefreshCw size={13} /> Refresh</Button><Button size="sm" onClick={() => setCreateOpen(true)}><Plus size={13} /> Create snapshot</Button></div></div>{loading ? <div className="empty-state">Loading report snapshots…</div> : !reports.length ? <div className="empty-state"><FileText size={22} /><strong>No report snapshots</strong><span>Create a frozen snapshot from current workspace data to begin a source-grounded review.</span><Button size="sm" onClick={() => setCreateOpen(true)}><Plus size={13} /> Create snapshot</Button></div> : <div style={{ display: "grid", gridTemplateColumns: "minmax(230px, .8fr) minmax(0, 2fr)", gap: 18, alignItems: "start" }}><section className="panel"><div className="panel-header"><h2>Snapshots</h2><span className="count-badge">{reports.length}</span></div><div style={{ display: "grid", gap: 6 }}>{reports.map((report) => <button type="button" key={report.id} onClick={() => setSelectedId(report.id)} aria-pressed={report.id === selectedId} style={{ textAlign: "left", border: report.id === selectedId ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 8, padding: 10, background: "var(--surface)", color: "inherit", cursor: "pointer" }}><strong>{label(report.audience)}</strong><small style={{ display: "block", color: "var(--muted)", marginTop: 3 }}>{report.datasetVersion} · {label(report.status)}</small><small style={{ display: "block", color: report.redactionStatus === "approved" ? "#16794c" : "#b45309", marginTop: 3 }}>Redaction: {label(report.redactionStatus)}</small></button>)}</div></section>{selected && <div style={{ display: "grid", gap: 14 }}><section className="panel"><div className="panel-header"><div><h2>{label(selected.audience)} report</h2><p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 12 }}>Frozen dataset {selected.datasetVersion} · created {date(selected.createdAt)}</p></div>{selected.narrative !== undefined && selected.narrative !== null && <a className="button button-ghost" href={`/api/v1/reports/${selected.id}/preview`} target="_blank" rel="noreferrer">Preview <ExternalLink size={13} /></a>}</div><div style={{ display: "flex", gap: 8, flexWrap: "wrap", fontSize: 11 }}><span className="count-badge">Status: {label(selected.status)}</span><span className="count-badge">Redaction: {label(selected.redactionStatus)}</span>{selected.renderedHash && <span className="count-badge">Checksum: {selected.renderedHash.slice(0, 12)}…</span>}</div>{selected.narrative !== undefined && selected.narrative !== null ? <iframe title="Frozen report preview" src={`/api/v1/reports/${selected.id}/preview`} style={{ width: "100%", minHeight: 430, border: "1px solid var(--border)", borderRadius: 8, marginTop: 12, background: "white" }} /> : <p className="property-hint" style={{ marginTop: 12 }}>Narrative is not attached yet. The snapshot remains reviewable as source data.</p>}<details style={{ marginTop: 12 }}><summary style={{ cursor: "pointer", fontSize: 12 }}>Frozen source data</summary><pre style={{ maxHeight: 240, overflow: "auto", fontSize: 10, background: "var(--surface-muted)", padding: 10, borderRadius: 8 }}>{JSON.stringify(selected.sourceData, null, 2)}</pre></details></section><section className="panel"><div className="panel-header"><h2><ShieldCheck size={16} style={{ verticalAlign: "-3px", marginRight: 5 }} />Approval and delivery</h2></div><label style={{ fontSize: 12 }}>Decision reason<textarea className="field" rows={2} value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} placeholder="Explain the approval or rejection." style={{ width: "100%", marginTop: 5, resize: "vertical" }} /></label><div style={{ display: "flex", gap: 6, marginTop: 8 }}><Button size="sm" onClick={() => void decide("approved")} disabled={selected.status === "approved"}><Check size={13} /> Approve</Button><Button variant="ghost" size="sm" onClick={() => void decide("rejected")} disabled={selected.status === "rejected"}><X size={13} /> Reject</Button></div><div style={{ borderTop: "1px solid var(--border)", marginTop: 14, paddingTop: 12 }}><strong style={{ fontSize: 12 }}>Queue delivery</strong><div style={{ display: "flex", gap: 6, marginTop: 7, flexWrap: "wrap" }}><select className="field" value={channel} onChange={(event) => setChannel(event.target.value as "slack" | "email")} aria-label="Delivery channel"><option value="slack">Slack</option><option value="email">Email</option></select><input className="field" value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={channel === "slack" ? "#channel" : "recipient@example.com"} aria-label="Delivery recipient" style={{ flex: 1, minWidth: 180 }} /><Button size="sm" onClick={() => void deliver()} disabled={selected.status !== "approved" || selected.redactionStatus !== "approved"}><Send size={13} /> Queue</Button></div><small className="property-hint">Delivery is enabled only after explicit approval and redaction approval.</small></div></section><section className="panel"><div className="panel-header"><h2>Delivery history</h2><span className="count-badge">{deliveries.length}</span></div>{deliveries.length ? <div style={{ display: "grid", gap: 7 }}>{deliveries.map((delivery) => <div key={delivery.id} className="activity-row"><span className="activity-dot" /><span style={{ flex: 1 }}><strong>{delivery.channel} · {delivery.recipient}</strong><small style={{ display: "block", color: "var(--muted)" }}>{label(delivery.status)} · {delivery.attempts} attempts · {date(delivery.lastAttemptAt ?? delivery.createdAt)}</small></span>{["failed", "needs_provider"].includes(delivery.status) && <Button variant="ghost" size="sm" onClick={() => void retry(delivery)}>Retry</Button>}</div>)}</div> : <p className="property-hint">No delivery attempts for this snapshot.</p>}</section></div>}</div>}
    {createOpen && <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setCreateOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="report-create-title"><header className="modal-header"><FileText size={16} /><h2 id="report-create-title">Create frozen report snapshot<button type="button" className="icon-button" onClick={() => setCreateOpen(false)} aria-label="Close"><X size={16} /></button></h2></header><div className="modal-body"><p className="property-hint">Curve captures current dashboard, project, and initiative data as an immutable source snapshot. Approval and redaction review happen before any delivery.</p><label>Audience<select className="field" value={audience} onChange={(event) => setAudience(event.target.value as Audience)}><option value="executive">Executive</option><option value="product_leadership">Product leadership</option><option value="engineering_leadership">Engineering leadership</option><option value="team">Team</option></select></label><div className="quality-note" style={{ marginTop: 12 }}><ShieldCheck size={14} />Source values are fetched at creation time and retained with a dataset version.</div></div><footer className="modal-footer"><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={() => void createSnapshot()} disabled={creating}>{creating ? "Freezing data…" : "Create snapshot"}</Button></footer></section></div>}
  </div>;
}
