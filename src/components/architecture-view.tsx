"use client";

import { useEffect, useMemo, useState } from "react";
import { Box, Database, GitCompareArrows, Link2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

type Snapshot = { id: string; revision: string; datasetHash: string; status: string; capturedAt: string };
type Component = { key: string; name: string; kind: string; description?: string | null; evidence: unknown; confidence: number };
type Relationship = { sourceKey: string; targetKey: string; type: string; confidence: number; evidence: unknown };
type Detail = Snapshot & { components: Component[]; relationships: Relationship[]; reviews: Array<{ id: string; status: string; createdAt: string }> };
type C4 = { level: string; nodes: Array<{ key: string; name: string; kind: string; description?: string | null }>; edges: Array<{ sourceKey: string; targetKey: string; type: string }> };
type Diff = { from: { id: string; revision: string }; to: { id: string; revision: string }; summary: { componentsAdded: number; componentsRemoved: number; componentsChanged: number; relationshipsAdded: number; relationshipsRemoved: number }; components: { added: Component[]; removed: Component[]; changed: Array<{ key: string }> }; relationships: { added: Relationship[]; removed: Relationship[] } };
type ThreatFinding = { id: string; componentKey: string; category: string; severity: string; title: string; mitigation: string; verification: string; status: string };
type ModelResult = { id: string; modelType: string; result: unknown; assumptions: unknown; status: string; confidence: number; createdAt: string };

const levels = ["system", "container", "component"] as const;
function formatDate(value: string) { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }
function kindIcon(kind: string) { if (kind === "database") return Database; if (kind === "container") return Box; return Link2; }
function evidenceList(value: unknown) { return Array.isArray(value) ? value.filter((item): item is { source?: string; line?: number; confidence?: number } => typeof item === "object" && item !== null) : []; }

function Graph({ graph }: { graph: C4 }) {
  const positions = useMemo(() => new Map(graph.nodes.map((node, index) => [node.key, { x: 24 + (index % 3) * 240, y: 28 + Math.floor(index / 3) * 124 }])), [graph.nodes]);
  const width = 720;
  const height = Math.max(190, 56 + Math.ceil(graph.nodes.length / 3) * 124);
  return <div>
    <svg role="img" aria-labelledby="architecture-graph-title architecture-graph-description" viewBox={`0 0 ${width} ${height}`} style={{ width: "100%", minHeight: 190, background: "var(--surface-muted)", borderRadius: 10, border: "1px solid var(--border)" }}>
      <title id="architecture-graph-title">{graph.level} architecture graph</title>
      <desc id="architecture-graph-description">Architecture components and evidence-backed relationships. The table below provides the same information.</desc>
      <defs><marker id="architecture-arrow" markerWidth="8" markerHeight="8" refX="7" refY="3" orient="auto"><path d="M0,0 L0,6 L7,3 z" fill="#94a3b8" /></marker></defs>
      {graph.edges.map((edge, index) => { const source = positions.get(edge.sourceKey); const target = positions.get(edge.targetKey); if (!source || !target) return null; return <g key={`${edge.sourceKey}-${edge.targetKey}-${edge.type}-${index}`}><line x1={source.x + 82} y1={source.y + 36} x2={target.x + 82} y2={target.y + 36} stroke="#94a3b8" strokeWidth="1.5" markerEnd="url(#architecture-arrow)" /><text x={(source.x + target.x) / 2 + 82} y={(source.y + target.y) / 2 + 31} textAnchor="middle" fill="#64748b" fontSize="10">{edge.type}</text></g>; })}
      {graph.nodes.map((node) => { const position = positions.get(node.key)!; const Icon = kindIcon(node.kind); return <g key={node.key} tabIndex={0} aria-label={`${node.name}, ${node.kind}`}><rect x={position.x} y={position.y} width="164" height="72" rx="9" fill="white" stroke="#6366f1" /><foreignObject x={position.x + 10} y={position.y + 10} width="144" height="54"><div style={{ fontSize: 11, color: "#111827", overflow: "hidden" }}><div style={{ fontWeight: 650, display: "flex", gap: 5, alignItems: "center" }}><Icon size={12} aria-hidden="true" />{node.name}</div><div style={{ color: "#64748b", marginTop: 5 }}>{node.kind}</div></div></foreignObject></g>; })}
    </svg>
    <table className="data-table" style={{ marginTop: 10 }}><caption className="sr-only">{graph.level} architecture graph data</caption><thead><tr><th>Component</th><th>Kind</th><th>Relationships</th></tr></thead><tbody>{graph.nodes.map((node) => <tr key={node.key}><td><strong>{node.name}</strong><small style={{ display: "block", color: "var(--muted)" }}>{node.key}</small></td><td>{node.kind}</td><td>{graph.edges.filter((edge) => edge.sourceKey === node.key || edge.targetKey === node.key).map((edge) => `${edge.sourceKey === node.key ? "→" : "←"} ${edge.type}`).join(", ") || "—"}</td></tr>)}</tbody></table>
  </div>;
}

export function ArchitectureView({ announce }: { announce: (message: string) => void }) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [graph, setGraph] = useState<C4 | null>(null);
  const [level, setLevel] = useState<(typeof levels)[number]>("container");
  const [compareId, setCompareId] = useState<string>("");
  const [diff, setDiff] = useState<Diff | null>(null);
  const [threatFindings, setThreatFindings] = useState<ThreatFinding[]>([]);
  const [modelResults, setModelResults] = useState<ModelResult[]>([]);
  const [generatingThreats, setGeneratingThreats] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => { void fetch("/api/v1/architecture/snapshots", { cache: "no-store" }).then(async (response) => { const body = await response.json() as { data?: Snapshot[]; error?: { message?: string } }; if (!response.ok) throw new Error(body.error?.message ?? "Architecture snapshots could not be loaded."); if (active) { const next = body.data ?? []; setSnapshots(next); setSelectedId(next[0]?.id ?? null); setCompareId(next[1]?.id ?? ""); } }).catch((error) => { if (active) announce(error instanceof Error ? error.message : "Architecture snapshots could not be loaded."); }).finally(() => { if (active) setLoading(false); }); }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [announce]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void Promise.all([fetch(`/api/v1/architecture/snapshots/${selectedId}`, { cache: "no-store", signal: controller.signal }), fetch(`/api/v1/architecture/snapshots/${selectedId}/c4?level=${level}`, { cache: "no-store", signal: controller.signal }), fetch(`/api/v1/architecture/snapshots/${selectedId}/threat-findings`, { cache: "no-store", signal: controller.signal }), fetch(`/api/v1/architecture/snapshots/${selectedId}/models`, { cache: "no-store", signal: controller.signal })]).then(async ([detailResponse, graphResponse, threatResponse, modelResponse]) => { const detailBody = await detailResponse.json() as { data?: Detail; error?: { message?: string } }; const graphBody = await graphResponse.json() as { data?: C4; error?: { message?: string } }; const threatBody = await threatResponse.json() as { data?: ThreatFinding[]; error?: { message?: string } }; const modelBody = await modelResponse.json() as { data?: ModelResult[]; error?: { message?: string } }; if (!detailResponse.ok || !graphResponse.ok || !threatResponse.ok || !modelResponse.ok) throw new Error(detailBody.error?.message ?? graphBody.error?.message ?? threatBody.error?.message ?? modelBody.error?.message ?? "Architecture snapshot could not be loaded."); if (active) { setDetail(detailBody.data ?? null); setGraph(graphBody.data ?? null); setThreatFindings(threatBody.data ?? []); setModelResults(modelBody.data ?? []); } }).catch((error) => { if (active && error instanceof Error && error.name !== "AbortError") announce(error.message); }); }, 0);
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [announce, level, selectedId]);

  const compare = async () => {
    if (!selectedId || !compareId || selectedId === compareId) { announce("Choose two different architecture snapshots to compare."); return; }
    try { const response = await fetch(`/api/v1/architecture/snapshots/compare?from=${encodeURIComponent(compareId)}&to=${encodeURIComponent(selectedId)}`, { cache: "no-store" }); const body = await response.json() as { data?: Diff; error?: { message?: string } }; if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Architecture comparison failed."); setDiff(body.data); announce("Architecture comparison loaded."); } catch (error) { announce(error instanceof Error ? error.message : "Architecture comparison failed."); }
  };

  const generateThreatModel = async () => {
    if (!selectedId || generatingThreats) return;
    setGeneratingThreats(true);
    try {
      const response = await fetch(`/api/v1/architecture/snapshots/${selectedId}/threat-findings`, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() } });
      const body = await response.json() as { data?: ThreatFinding[]; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Threat modeling failed.");
      setThreatFindings(body.data);
      announce(`Threat model generated with ${body.data.length} findings.`);
    } catch (error) { announce(error instanceof Error ? error.message : "Threat modeling failed."); }
    finally { setGeneratingThreats(false); }
  };

  return <div>
    <div className="page-header"><div className="page-heading"><div className="eyebrow">Architecture evidence</div><h1>Architecture graph</h1><p>Versioned C4 views grounded in repository and runtime evidence.</p></div><div className="header-actions"><Button variant="ghost" size="sm" onClick={() => window.location.reload()}><RefreshCw size={13} /> Refresh</Button></div></div>
    {loading ? <div className="empty-state">Loading architecture snapshots…</div> : !snapshots.length ? <div className="empty-state"><strong>No architecture snapshots yet</strong><span>Run the deterministic extractor or ingest a reviewed snapshot to make the graph available.</span></div> : <div style={{ display: "grid", gridTemplateColumns: "minmax(220px, .8fr) minmax(0, 2fr)", gap: 18, alignItems: "start" }}>
      <section className="panel" aria-labelledby="snapshot-list-heading"><div className="panel-header"><h2 id="snapshot-list-heading">Snapshots</h2><span className="count-badge">{snapshots.length}</span></div><div style={{ display: "grid", gap: 6 }}>{snapshots.map((snapshot) => <button key={snapshot.id} type="button" onClick={() => { setSelectedId(snapshot.id); setDiff(null); }} aria-pressed={selectedId === snapshot.id} style={{ textAlign: "left", border: selectedId === snapshot.id ? "1px solid var(--accent)" : "1px solid var(--border)", borderRadius: 8, background: "var(--surface)", padding: 10, color: "inherit", cursor: "pointer" }}><strong>{snapshot.revision}</strong><small style={{ display: "block", color: "var(--muted)", marginTop: 3 }}>{formatDate(snapshot.capturedAt)} · {snapshot.status}</small></button>)}</div></section>
      {detail && graph && <div style={{ display: "grid", gap: 14 }}><section className="panel"><div className="panel-header"><div><h2>{detail.revision}</h2><p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 12 }}>Captured {formatDate(detail.capturedAt)} · dataset {detail.datasetHash.slice(0, 12)}…</p></div><div style={{ display: "flex", gap: 6 }} aria-label="C4 level"><span className="sr-only" id="c4-level-label">C4 level</span>{levels.map((candidate) => <Button key={candidate} variant={candidate === level ? "default" : "ghost"} size="sm" onClick={() => setLevel(candidate)} aria-label={`${candidate} C4 view`}>{candidate}</Button>)}</div></div><Graph graph={graph} /></section><section className="panel"><div className="panel-header"><h2>Evidence register</h2><span className="count-badge">{detail.components.length} components · {detail.relationships.length} edges</span></div><div style={{ display: "grid", gap: 8 }}>{detail.components.map((component) => { const evidence = evidenceList(component.evidence); return <article key={component.key} style={{ borderBottom: "1px solid var(--border)", paddingBottom: 8 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}><span><strong>{component.name}</strong><small style={{ display: "block", color: "var(--muted)" }}>{component.key} · {component.kind}</small></span><span title="Confidence">{component.confidence}%</span></div>{evidence.length > 0 ? <ul style={{ margin: "5px 0 0 16px", color: "var(--muted)", fontSize: 11 }}>{evidence.map((item, index) => <li key={`${component.key}-${index}`}>{item.source ?? "Unspecified source"}{item.line ? `:${item.line}` : ""}{typeof item.confidence === "number" ? ` · ${item.confidence}%` : ""}</li>)}</ul> : <small style={{ color: "#b45309" }}>No source evidence recorded; review required.</small>}</article>; })}</div></section><section className="panel"><div className="panel-header"><div><h2>Availability and threat model</h2><p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 12 }}>Results remain proposed until reviewed by an owner.</p></div><Button size="sm" onClick={() => void generateThreatModel()} disabled={generatingThreats}>{generatingThreats ? "Generating…" : "Generate threat findings"}</Button></div>{modelResults.length > 0 ? <div className="metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>{modelResults.map((model) => { const result = model.result && typeof model.result === "object" && !Array.isArray(model.result) ? model.result as { availabilityPercent?: number; annualExpectedDowntimeMinutes?: number } : {}; return <div className="metric-card" key={model.id}><span className="metric-label">{model.modelType}</span><strong>{typeof result.availabilityPercent === "number" ? `${result.availabilityPercent.toFixed(3)}%` : model.status}</strong><small style={{ display: "block", color: "var(--muted)" }}>{typeof result.annualExpectedDowntimeMinutes === "number" ? `${result.annualExpectedDowntimeMinutes.toFixed(1)} min/year · ` : ""}{model.confidence}% confidence</small></div>; })}</div> : <p style={{ color: "var(--muted)", fontSize: 12 }}>No availability model has been recorded for this snapshot.</p>}<div style={{ marginTop: 12 }}><h3 style={{ fontSize: 14 }}>Threat findings <span className="count-badge">{threatFindings.length}</span></h3>{threatFindings.length > 0 ? <div style={{ display: "grid", gap: 6 }}>{threatFindings.slice(0, 12).map((finding) => <article key={finding.id} style={{ borderTop: "1px solid var(--border)", paddingTop: 7 }}><div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}><strong>{finding.title}</strong><span className="status-badge">{finding.severity}</span></div><small style={{ display: "block", color: "var(--muted)", marginTop: 3 }}>{finding.componentKey} · {finding.category} · {finding.status}</small><p style={{ margin: "5px 0 0", fontSize: 12 }}>{finding.mitigation}</p></article>)}</div> : <p style={{ color: "var(--muted)", fontSize: 12 }}>No threat findings have been generated.</p>}</div></section><section className="panel"><div className="panel-header"><h2>Compare revisions</h2><GitCompareArrows size={16} aria-hidden="true" /></div><div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><label style={{ fontSize: 12 }}>Baseline<select className="field" value={compareId} onChange={(event) => setCompareId(event.target.value)} aria-label="Baseline architecture snapshot"><option value="">Select snapshot</option>{snapshots.filter((snapshot) => snapshot.id !== selectedId).map((snapshot) => <option key={snapshot.id} value={snapshot.id}>{snapshot.revision}</option>)}</select></label><Button size="sm" onClick={() => void compare()}><GitCompareArrows size={13} /> Compare</Button></div>{diff && <div style={{ marginTop: 12 }}><div className="metric-grid" style={{ gridTemplateColumns: "repeat(5, minmax(0, 1fr))" }}>{Object.entries(diff.summary).map(([key, value]) => <div className="metric-card" key={key}><span className="metric-label">{key.replace("components", "components ").replace("relationships", "relationships ")}</span><strong>{value}</strong></div>)}</div><p style={{ color: "var(--muted)", fontSize: 11 }}>Comparison is derived from immutable snapshots: {diff.from.revision} → {diff.to.revision}.</p></div>}</section></div>}
    </div>}
  </div>;
}
