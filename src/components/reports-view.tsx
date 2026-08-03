"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, FileText, Plus, RefreshCw, Send, ShieldCheck, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Report = { id: string; teamId?: string | null; audience: string; datasetVersion: string; status: string; redactionStatus: string; renderedUri?: string | null; renderedHash?: string | null; renderedPdfUri?: string | null; renderedPdfHash?: string | null; createdAt: string; sourceData: Record<string, unknown>; narrative?: unknown };
type Delivery = { id: string; channel: string; recipient: string; status: string; attempts: number; providerResponse?: unknown; createdAt: string; lastAttemptAt?: string | null };
type Audience = "executive" | "product_leadership" | "engineering_leadership" | "team";
type Dashboard = { blockedCount: number; completedCount: number; flow?: { wip: number; throughput: number; previousThroughput: number } };
type NarrativeSection = { heading: string; body: string; citations: string[] };
type NarrativeSource = { sourceType: string; sourceId: string; label: string };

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
  const [narrativeOpen, setNarrativeOpen] = useState(false);
  const [narrativeSaving, setNarrativeSaving] = useState(false);
  const [narrativeSections, setNarrativeSections] = useState<NarrativeSection[]>([]);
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

  const narrativeSources: NarrativeSource[] = selected ? Object.keys(selected.sourceData).map((sourceId) => ({ sourceId, label: label(sourceId), sourceType: sourceId === "dashboard" ? "metric" : "workspace_snapshot" })) : [];
  const openNarrativeComposer = () => {
    if (!selected || selected.status !== "draft") { announce("Only a draft report can receive a narrative."); return; }
    const firstSource = narrativeSources[0]?.sourceId;
    setNarrativeSections([{ heading: "Executive summary", body: "", citations: firstSource ? [firstSource] : [] }]);
    setNarrativeOpen(true);
  };
  const updateNarrativeSection = (index: number, field: "heading" | "body", value: string) => setNarrativeSections((current) => current.map((section, candidateIndex) => candidateIndex === index ? { ...section, [field]: value } : section));
  const toggleNarrativeCitation = (index: number, sourceId: string) => setNarrativeSections((current) => current.map((section, candidateIndex) => candidateIndex === index ? { ...section, citations: section.citations.includes(sourceId) ? section.citations.filter((citation) => citation !== sourceId) : [...section.citations, sourceId] } : section));
  const saveNarrative = async () => {
    if (!selected || !narrativeSections.length || narrativeSections.some((section) => !section.heading.trim() || !section.body.trim() || !section.citations.length)) { announce("Each narrative section needs a heading, body, and at least one source citation."); return; }
    if (!narrativeSources.length) { announce("The frozen snapshot has no source keys available for citation."); return; }
    setNarrativeSaving(true);
    try {
      const response = await fetch(`/api/v1/reports/${selected.id}/narrative`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ sections: narrativeSections.map((section) => ({ ...section, heading: section.heading.trim(), body: section.body.trim(), metrics: {} })), sources: narrativeSources }) });
      const body = await response.json() as { data?: unknown; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Narrative could not be attached.");
      setNarrativeOpen(false); await load(); announce("Source-grounded narrative attached and rendered from the frozen snapshot.");
    } catch (error) { announce(error instanceof Error ? error.message : "Narrative could not be attached."); }
    finally { setNarrativeSaving(false); }
  };

  return <div>
    <div className="page-header"><div className="page-heading"><div className="eyebrow">Stakeholder communication</div><h1>Reports</h1><p>Review frozen source snapshots, approve redaction, and track authorized delivery.</p></div><div className="header-actions"><Button variant="ghost" size="sm" onClick={() => void load()}><RefreshCw size={13} /> Refresh</Button><Button size="sm" onClick={() => setCreateOpen(true)}><Plus size={13} /> Create snapshot</Button></div></div>
    {loading ? <div className="empty-state">Loading report snapshots…</div> : !reports.length ? <div className="empty-state"><FileText size={22} /><strong>No report snapshots</strong><span>Create a frozen snapshot from current workspace data to begin a source-grounded review.</span><Button size="sm" onClick={() => setCreateOpen(true)}><Plus size={13} /> Create snapshot</Button></div> : <div className="reports-layout"><section className="panel"><div className="panel-header"><h2>Snapshots</h2><span className="count-badge">{reports.length}</span></div><div className="report-list">{reports.map((report) => <button type="button" key={report.id} onClick={() => setSelectedId(report.id)} aria-pressed={report.id === selectedId} className={`report-list-item ${report.id === selectedId ? "selected" : ""}`}><strong>{label(report.audience)}</strong><small>{report.datasetVersion} · {label(report.status)}</small><small className={report.redactionStatus === "approved" ? "approved-text" : "pending-text"}>Redaction: {label(report.redactionStatus)}</small></button>)}</div></section>{selected && <div className="report-detail"><section className="panel"><div className="panel-header"><div><h2>{label(selected.audience)} report</h2><p className="panel-subtitle">Frozen dataset {selected.datasetVersion} · created {date(selected.createdAt)}</p></div><div className="header-actions"><Button variant="ghost" size="sm" onClick={openNarrativeComposer} disabled={selected.status !== "draft"}>{selected.narrative !== undefined && selected.narrative !== null ? "Edit narrative" : "Add narrative"}</Button>{selected.narrative !== undefined && selected.narrative !== null && <a className="button button-ghost" href={`/api/v1/reports/${selected.id}/preview`} target="_blank" rel="noreferrer">Preview <ExternalLink size={13} /></a>}</div></div><div className="report-statuses"><span className="count-badge">Status: {label(selected.status)}</span><span className="count-badge">Redaction: {label(selected.redactionStatus)}</span>{selected.renderedHash && <span className="count-badge">Checksum: {selected.renderedHash.slice(0, 12)}…</span>}</div>{selected.narrative !== undefined && selected.narrative !== null ? <iframe title="Frozen report preview" src={`/api/v1/reports/${selected.id}/preview`} className="report-preview" /> : <p className="property-hint report-note">Add a narrative to render this frozen source snapshot as a stakeholder-ready report.</p>}<details className="source-details"><summary>Frozen source data</summary><pre>{JSON.stringify(selected.sourceData, null, 2)}</pre></details></section><section className="panel"><div className="panel-header"><h2><ShieldCheck size={16} style={{ verticalAlign: "-3px", marginRight: 5 }} />Approval and delivery</h2></div><label className="report-label">Decision reason<textarea className="field" rows={2} value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} placeholder="Explain the approval or rejection." /></label><div className="decision-actions"><Button size="sm" onClick={() => void decide("approved")} disabled={selected.status === "approved"}><Check size={13} /> Approve</Button><Button variant="ghost" size="sm" onClick={() => void decide("rejected")} disabled={selected.status === "rejected"}><X size={13} /> Reject</Button></div><div className="delivery-compose"><strong>Queue delivery</strong><div className="delivery-fields"><select className="field" value={channel} onChange={(event) => setChannel(event.target.value as "slack" | "email")} aria-label="Delivery channel"><option value="slack">Slack</option><option value="email">Email</option></select><input className="field" value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder={channel === "slack" ? "#channel" : "recipient@example.com"} aria-label="Delivery recipient" /><Button size="sm" onClick={() => void deliver()} disabled={selected.status !== "approved" || selected.redactionStatus !== "approved"}><Send size={13} /> Queue</Button></div><small className="property-hint">Delivery is enabled only after explicit approval and redaction approval.</small></div></section><section className="panel"><div className="panel-header"><h2>Delivery history</h2><span className="count-badge">{deliveries.length}</span></div>{deliveries.length ? <div className="delivery-list">{deliveries.map((delivery) => <div key={delivery.id} className="activity-row"><span className="activity-dot" /><span className="delivery-copy"><strong>{delivery.channel} · {delivery.recipient}</strong><small>{label(delivery.status)} · {delivery.attempts} attempts · {date(delivery.lastAttemptAt ?? delivery.createdAt)}</small></span>{["failed", "needs_provider"].includes(delivery.status) && <Button variant="ghost" size="sm" onClick={() => void retry(delivery)}>Retry</Button>}</div>)}</div> : <p className="property-hint">No delivery attempts for this snapshot.</p>}</section></div>}</div>}
    {createOpen && <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setCreateOpen(false)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="report-create-title"><header className="modal-header"><FileText size={16} /><h2 id="report-create-title">Create frozen report snapshot<button type="button" className="icon-button" onClick={() => setCreateOpen(false)} aria-label="Close"><X size={16} /></button></h2></header><div className="modal-body"><p className="property-hint">Curve captures current dashboard, project, and initiative data as an immutable source snapshot. Approval and redaction review happen before any delivery.</p><label>Audience<select className="field" value={audience} onChange={(event) => setAudience(event.target.value as Audience)}><option value="executive">Executive</option><option value="product_leadership">Product leadership</option><option value="engineering_leadership">Engineering leadership</option><option value="team">Team</option></select></label><div className="quality-note" style={{ marginTop: 12 }}><ShieldCheck size={14} />Source values are fetched at creation time and retained with a dataset version.</div></div><footer className="modal-footer"><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={() => void createSnapshot()} disabled={creating}>{creating ? "Freezing data…" : "Create snapshot"}</Button></footer></section></div>}
    {narrativeOpen && selected && <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setNarrativeOpen(false)}><section className="modal report-narrative-modal" role="dialog" aria-modal="true" aria-labelledby="report-narrative-title"><header className="modal-header"><FileText size={16} /><h2 id="report-narrative-title">Author source-grounded narrative<button type="button" className="icon-button" onClick={() => setNarrativeOpen(false)} aria-label="Close"><X size={16} /></button></h2></header><div className="modal-body"><p className="property-hint">Every section must cite at least one source from the frozen snapshot. The server verifies the citations before rendering.</p>{narrativeSections.map((section, index) => <div className="narrative-section-editor" key={index}><div className="narrative-editor-heading"><strong>Section {index + 1}</strong>{narrativeSections.length > 1 && <Button variant="ghost" size="icon" onClick={() => setNarrativeSections((current) => current.filter((_, candidateIndex) => candidateIndex !== index))} aria-label={`Remove section ${index + 1}`}><Trash2 size={13} /></Button>}</div><label>Heading<input className="field" value={section.heading} onChange={(event) => updateNarrativeSection(index, "heading", event.target.value)} /></label><label>Body<textarea className="field" rows={5} value={section.body} onChange={(event) => updateNarrativeSection(index, "body", event.target.value)} placeholder="Describe the current product evolution, release outlook, blockers, and risks." /></label><fieldset className="narrative-citations"><legend>Sources</legend>{narrativeSources.map((source) => <label key={source.sourceId}><input type="checkbox" checked={section.citations.includes(source.sourceId)} onChange={() => toggleNarrativeCitation(index, source.sourceId)} />{source.label}</label>)}</fieldset></div>)}<Button variant="secondary" size="sm" onClick={() => setNarrativeSections((current) => [...current, { heading: "", body: "", citations: narrativeSources[0]?.sourceId ? [narrativeSources[0].sourceId] : [] }])}><Plus size={13} /> Add section</Button></div><footer className="modal-footer"><Button variant="ghost" onClick={() => setNarrativeOpen(false)}>Cancel</Button><Button onClick={() => void saveNarrative()} disabled={narrativeSaving || !narrativeSections.length}>{narrativeSaving ? "Rendering…" : "Attach narrative"}</Button></footer></section></div>}
  </div>;
}
