"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock3, ExternalLink, GitBranch, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type AgentRunSummary = {
  id: string;
  state: string;
  sourceRevision: string;
  taskPacketHash: string;
  budgetCents: number;
  failureReason?: string | null;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
};

type AgentApproval = {
  id: string;
  class: string;
  status: string;
  scope: Record<string, unknown>;
  requestedAt: string;
  expiresAt: string;
  reason?: string | null;
};

type AgentEvent = { id: string; sequence: number; type: string; payload: Record<string, unknown>; createdAt: string };
type AgentArtifact = { id: string; kind: string; uri: string; checksum?: string | null; metadata: Record<string, unknown>; createdAt: string };
type AgentRunDetail = AgentRunSummary & { events: AgentEvent[]; approvals: AgentApproval[]; artifacts: AgentArtifact[] };
type UIEvidenceSummary = { id: string; route: string; browser: string; environment: string; commitRevision: string; screenshotUri?: string | null; accessibilityUri?: string | null; traceUri?: string | null; redactionStatus: string; createdAt: string };

function label(value: string) { return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function date(value?: string | null) { return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—"; }
function isLink(value: string) { return /^https?:\/\//i.test(value); }

export function AgentRunPanel({ issueId, announce }: { issueId: string; announce: (message: string) => void }) {
  const [runs, setRuns] = useState<AgentRunSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AgentRunDetail | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadRuns = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(`/api/v1/issues/${issueId}/agent-runs`, { cache: "no-store", signal });
    const body = await response.json() as { data?: AgentRunSummary[]; error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? "Agent runs could not be loaded.");
    const next = body.data ?? [];
    setRuns(next);
    setSelectedId((current) => current && next.some((run) => run.id === current) ? current : next[0]?.id ?? null);
    if (!next.length) setDetail(null);
    return next;
  }, [issueId]);

  const loadDetail = useCallback(async (runId: string, signal?: AbortSignal) => {
    const response = await fetch(`/api/v1/agent-runs/${runId}`, { cache: "no-store", signal });
    const body = await response.json() as { data?: AgentRunDetail; error?: { message?: string } };
    if (!response.ok) throw new Error(body.error?.message ?? "Agent run could not be loaded.");
    if (body.data) setDetail(body.data);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const initialLoad = window.setTimeout(() => { void loadRuns(controller.signal).catch((error) => { if (error instanceof Error && error.name !== "AbortError") announce(error.message); }).finally(() => setLoading(false)); }, 0);
    const interval = window.setInterval(() => { void loadRuns(controller.signal).catch(() => undefined); }, 4_000);
    return () => { controller.abort(); window.clearTimeout(initialLoad); window.clearInterval(interval); };
  }, [announce, loadRuns]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const initialLoad = window.setTimeout(() => { void loadDetail(selectedId, controller.signal).catch((error) => { if (error instanceof Error && error.name !== "AbortError") announce(error.message); }); }, 0);
    const interval = window.setInterval(() => { void loadDetail(selectedId, controller.signal).catch(() => undefined); }, 4_000);
    return () => { controller.abort(); window.clearTimeout(initialLoad); window.clearInterval(interval); };
  }, [announce, loadDetail, selectedId]);

  const selectedDetail = detail?.id === selectedId ? detail : null;
  const pendingApprovals = useMemo(() => selectedDetail?.approvals.filter((approval) => approval.status === "pending") ?? [], [selectedDetail]);
  const decide = async (approval: AgentApproval, decision: "approved" | "rejected") => {
    const trimmed = reason.trim();
    if (!trimmed) { announce("Add a reason before deciding an approval."); return; }
    setBusy(approval.id);
    try {
      const response = await fetch(`/api/v1/agent-runs/${selectedDetail?.id}/approvals`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ approvalId: approval.id, decision, reason: trimmed }) });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Approval decision failed.");
      setReason("");
      announce(decision === "approved" ? "Approval granted." : "Approval rejected.");
      if (selectedDetail) await loadDetail(selectedDetail.id);
      await loadRuns();
    } catch (error) { announce(error instanceof Error ? error.message : "Approval decision failed."); }
    finally { setBusy(null); }
  };

  return <><section className="detail-section" aria-labelledby="agent-runs-heading">
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <h3 id="agent-runs-heading">Agent work · {runs.length}</h3>
      {runs.some((run) => ["queued", "provisioning", "running", "awaiting_input", "awaiting_approval"].includes(run.state)) && <span className="property-hint" role="status">Live</span>}
    </div>
    {loading && !runs.length ? <p className="property-hint">Loading execution history…</p> : !runs.length ? <p className="property-hint">No delegated agent runs are linked to this issue.</p> : <>
      <div style={{ display: "grid", gap: 6 }}>
        {runs.map((run) => <button key={run.id} type="button" onClick={() => setSelectedId(run.id)} aria-pressed={selectedId === run.id} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, textAlign: "left", width: "100%", border: selectedId === run.id ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 8, background: "var(--surface)", padding: "8px 10px", color: "inherit", cursor: "pointer" }}>
          <span><strong>{label(run.state)}</strong><small style={{ display: "block", color: "var(--muted)", marginTop: 2 }}><GitBranch size={11} style={{ verticalAlign: "-2px", marginRight: 4 }} />{run.sourceRevision}</small></span>
          <span style={{ color: run.state === "failed" ? "#b91c1c" : "var(--muted)", fontSize: 11 }}>{run.failureReason ? "Failed" : date(run.createdAt)}</span>
        </button>)}
      </div>
      {selectedDetail && <div style={{ marginTop: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, fontSize: 11 }}>
          <span><span className="property-label">Source revision</span><code>{selectedDetail.sourceRevision}</code></span>
          <span><span className="property-label">Budget</span>${(selectedDetail.budgetCents / 100).toFixed(2)}</span>
          <span><span className="property-label">Started</span>{date(selectedDetail.startedAt)}</span>
          <span><span className="property-label">Finished</span>{date(selectedDetail.finishedAt)}</span>
        </div>
        {selectedDetail.failureReason && <p style={{ color: "#b91c1c", fontSize: 11, margin: "10px 0 0" }}><X size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />{selectedDetail.failureReason}</p>}
        {pendingApprovals.length > 0 && <div style={{ marginTop: 12, padding: 10, borderRadius: 8, background: "#fff8e8", border: "1px solid #f3d49b" }}>
          <strong style={{ fontSize: 11 }}><ShieldCheck size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />Approval required</strong>
          {pendingApprovals.map((approval) => <div key={approval.id} style={{ marginTop: 8, fontSize: 11 }}><span>{label(approval.class)} · expires {date(approval.expiresAt)}</span><textarea className="field" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Reason for this decision" aria-label={`Reason for ${label(approval.class)} approval`} style={{ width: "100%", marginTop: 6, resize: "vertical" }} /><div style={{ display: "flex", gap: 6, marginTop: 6 }}><Button size="sm" onClick={() => void decide(approval, "approved")} disabled={busy === approval.id}><Check size={12} /> Approve</Button><Button variant="ghost" size="sm" onClick={() => void decide(approval, "rejected")} disabled={busy === approval.id}><X size={12} /> Reject</Button></div></div>)}
        </div>}
        {selectedDetail.artifacts.length > 0 && <div style={{ marginTop: 12 }}><strong style={{ fontSize: 11 }}>Artifacts</strong>{selectedDetail.artifacts.map((artifact) => <div key={artifact.id} className="activity-row" style={{ marginTop: 6 }}><span className="activity-dot resolved" /><span style={{ minWidth: 0 }}><strong>{label(artifact.kind)}</strong><small style={{ display: "block", color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{isLink(artifact.uri) ? <a href={artifact.uri} target="_blank" rel="noreferrer">{artifact.uri} <ExternalLink size={11} style={{ verticalAlign: "-1px" }} /></a> : artifact.uri}</small></span></div>)}</div>}
        <details style={{ marginTop: 12 }}><summary style={{ cursor: "pointer", fontSize: 11, color: "var(--muted)" }}><Clock3 size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Event trail · {selectedDetail.events.length}</summary><div style={{ marginTop: 6, display: "grid", gap: 4 }}>{selectedDetail.events.slice().reverse().map((event) => <div key={event.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 10, color: "var(--muted)" }}><span>{event.sequence}. {event.type}</span><time>{date(event.createdAt)}</time></div>)}</div></details>
      </div>}
    </>}
  </section><UIEvidencePanel issueId={issueId} announce={announce} /></>;
}

function UIEvidencePanel({ issueId, announce }: { issueId: string; announce: (message: string) => void }) {
  const [evidence, setEvidence] = useState<UIEvidenceSummary[]>([]);
  useEffect(() => { const controller = new AbortController(); const timer = window.setTimeout(() => { void fetch(`/api/v1/ui-evidence?issueId=${encodeURIComponent(issueId)}`, { cache: "no-store", signal: controller.signal }).then(async (response) => { const body = await response.json() as { data?: UIEvidenceSummary[]; error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "UI evidence could not be loaded."); setEvidence(body.data ?? []); }).catch((error) => { if (error instanceof Error && error.name !== "AbortError") announce(error.message); }); }, 0); return () => { controller.abort(); window.clearTimeout(timer); }; }, [announce, issueId]);
  return <section className="detail-section" aria-labelledby="ui-evidence-heading"><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}><h3 id="ui-evidence-heading">UI evidence · {evidence.length}</h3>{evidence.length > 0 && <span className="property-hint">Review before coding</span>}</div>{evidence.length === 0 ? <p className="property-hint">No screenshots, accessibility reports, or traces are linked to this issue.</p> : <div style={{ display: "grid", gap: 6 }}>{evidence.map((item) => <article className="activity-row" key={item.id}><span className="activity-dot"/><span style={{ minWidth: 0 }}><strong>{item.route}</strong><small style={{ display: "block", color: "var(--muted)" }}>{item.environment} · {item.browser} · {item.commitRevision} · {item.redactionStatus}</small><small style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 3 }}>{item.screenshotUri && <a href={item.screenshotUri} target="_blank" rel="noreferrer">Screenshot</a>}{item.accessibilityUri && <a href={item.accessibilityUri} target="_blank" rel="noreferrer">Accessibility</a>}{item.traceUri && <a href={item.traceUri} target="_blank" rel="noreferrer">Trace</a>}</small></span></article>)}</div>}</section>;
}
