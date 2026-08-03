"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, MessageSquare, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CustomerInsightResponse } from "@/modules/evidence/application/customer-insight-schemas";

type Props = {
  workspaceSlug: string;
  targetType: "project" | "saved_view" | "issue";
  targetId: string;
  title?: string;
  announce: (message: string) => void;
};

async function responseData(response: Response) {
  const body = await response.json() as { data?: CustomerInsightResponse; error?: { message?: string } };
  if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Customer insights could not be loaded.");
  return body.data;
}

export function CustomerInsightPanel({ workspaceSlug, targetType, targetId, title = "Customer context", announce }: Props) {
  const [data, setData] = useState<CustomerInsightResponse | null>(null);
  const [theme, setTheme] = useState("");
  const [segment, setSegment] = useState("");
  const [includeInternal, setIncludeInternal] = useState(false);
  const [loading, setLoading] = useState(true);
  const parameterName = targetType === "saved_view" ? "viewId" : `${targetType}Id`;

  const query = useMemo(() => {
    const params = new URLSearchParams({ [parameterName]: targetId });
    if (theme.trim()) params.set("theme", theme.trim());
    if (segment.trim()) params.set("segment", segment.trim());
    if (includeInternal) params.set("includeInternal", "true");
    return params;
  }, [includeInternal, parameterName, segment, targetId, theme]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      setData(await responseData(await fetch(`/api/v1/customer-insights?${query.toString()}`, { cache: "no-store", signal })));
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        announce(error instanceof Error ? error.message : "Customer insights could not be loaded.");
      }
    } finally {
      setLoading(false);
    }
  }, [announce, query]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load]);

  const themeById = useMemo(() => new Map(data?.themes.map((item) => [item.id, item.title]) ?? []), [data]);
  const exportUrl = `/api/v1/customer-insights/export?${query.toString()}`;

  return (
    <section className="panel" aria-labelledby={`customer-context-${targetType}-${targetId}`}>
      <div className="panel-header">
        <div>
          <h2 id={`customer-context-${targetType}-${targetId}`}>{title}</h2>
          <span>{data ? `${data.totalEvidence} approved evidence record${data.totalEvidence === 1 ? "" : "s"} · ${data.totalThemes} accepted theme${data.totalThemes === 1 ? "" : "s"}` : "Manager-scoped customer evidence"}</span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button>
          <a className="filter-chip" href={exportUrl} download><Download size={13} /> CSV</a>
        </div>
      </div>
      <div className="form-row" style={{ padding: "12px 16px 0" }}>
        <label>Theme<input className="field" value={theme} onChange={(event) => setTheme(event.target.value)} placeholder="Navigation, reporting…" /></label>
        <label>Segment<input className="field" value={segment} onChange={(event) => setSegment(event.target.value)} placeholder="Enterprise" /></label>
        <label style={{ alignSelf: "end", minHeight: 32, display: "flex", alignItems: "center", gap: 7 }}><input type="checkbox" checked={includeInternal} onChange={(event) => setIncludeInternal(event.target.checked)} /> Include internal evidence</label>
      </div>
      <div className="property-hint" style={{ padding: "8px 16px 12px" }}><ShieldCheck size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />Restricted and expired quotes are excluded. Internal evidence requires an explicit manager filter and never enters CSV exports.</div>
      {loading && !data ? <div className="empty-settings">Loading contextual evidence…</div> : data?.evidence.length ? (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <caption className="sr-only">Customer evidence related to this {targetType.replace("_", " ")}</caption>
            <thead><tr>{["Customer", "Evidence", "Theme", "Source", "Confidence", "Drill-through"].map((label) => <th key={label} scope="col" style={{ textAlign: "left", padding: "9px 12px", borderTop: "1px solid var(--border)", color: "var(--muted)" }}>{label}</th>)}</tr></thead>
            <tbody>{data.evidence.map((item) => (
              <tr key={item.id}>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" }}><strong>{item.customer?.name ?? "Workspace signal"}</strong><small style={{ display: "block", color: "var(--muted)" }}>{item.customer?.segment ?? "No segment"}</small></td>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top", maxWidth: 420 }}><span>{item.quote}</span><small style={{ display: "block", color: "var(--muted)", marginTop: 4 }}>{item.kind.replaceAll("_", " ")}</small></td>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" }}>{item.themeIds.map((id) => themeById.get(id) ?? id).join(", ") || "Unclustered"}</td>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" }}>{item.sourceSystem}{item.sourceExternalId ? <small style={{ display: "block", color: "var(--muted)" }}>{item.sourceExternalId}</small> : null}</td>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" }}>{item.confidence ?? "—"}%</td>
                <td style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", verticalAlign: "top" }}><a href={`/w/${workspaceSlug}/evidence?evidence=${item.id}`}>Open evidence</a></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <div className="empty-settings"><MessageSquare size={22} /><strong>No approved customer context</strong><p>Link accepted, retained evidence to this {targetType.replace("_", " ")} to make the insight visible here.</p></div>}
      {data && <div className="property-hint" style={{ padding: "10px 16px", borderTop: "1px solid var(--border)" }}>Dataset {data.datasetVersion.slice(0, 12)} · {data.privacy.policy}</div>}
    </section>
  );
}
