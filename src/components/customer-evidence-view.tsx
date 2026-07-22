"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileText, MessageSquare, Plus, RefreshCw, ShieldCheck, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type Customer = {
  id: string;
  name: string;
  segment?: string | null;
  consentClass: "internal" | "customer_approved" | "restricted";
  retentionUntil?: string | null;
  createdAt: string;
  updatedAt: string;
};
type CustomerRequest = {
  id: string;
  customerId: string;
  title: string;
  quote?: string | null;
  sourceSystem: string;
  sourceExternalId?: string | null;
  status: string;
  linkedIssueId?: string | null;
  linkedProjectId?: string | null;
  createdAt: string;
};
type Evidence = {
  id: string;
  customerId?: string | null;
  requestId?: string | null;
  kind: string;
  quote: string;
  sourceUrl?: string | null;
  sensitivity: "internal" | "customer_approved" | "restricted";
  confidence?: number | null;
  reviewStatus: string;
  createdAt: string;
};
type Notice = { message: string; tone: "error" | "info" } | null;

const consentLabel: Record<Customer["consentClass"], string> = { internal: "Internal", customer_approved: "Customer approved", restricted: "Restricted" };
const dateLabel = (value?: string | null) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : "—";

async function readBody<T>(response: Response) {
  const body = await response.json() as { data?: T; error?: { message?: string } };
  if (!response.ok || body.data === undefined) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data;
}

export function CustomerEvidenceView({ announce }: { announce: (message: string) => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [composer, setComposer] = useState<"customer" | "request" | "evidence" | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerSegment, setCustomerSegment] = useState("");
  const [customerConsent, setCustomerConsent] = useState<Customer["consentClass"]>("internal");
  const [customerRetention, setCustomerRetention] = useState("");
  const [requestTitle, setRequestTitle] = useState("");
  const [requestQuote, setRequestQuote] = useState("");
  const [requestSource, setRequestSource] = useState("manual");
  const [evidenceKind, setEvidenceKind] = useState("customer_request");
  const [evidenceQuote, setEvidenceQuote] = useState("");
  const [evidenceSensitivity, setEvidenceSensitivity] = useState<Evidence["sensitivity"]>("internal");
  const [evidenceSourceUrl, setEvidenceSourceUrl] = useState("");
  const [evidenceConfidence, setEvidenceConfidence] = useState(80);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const responses = await Promise.all([
        fetch("/api/v1/customers", { cache: "no-store", signal }),
        fetch("/api/v1/customer-requests", { cache: "no-store", signal }),
        fetch("/api/v1/customer-evidence", { cache: "no-store", signal }),
      ]);
      const [nextCustomers, nextRequests, nextEvidence] = await Promise.all([
        readBody<Customer[]>(responses[0]),
        readBody<CustomerRequest[]>(responses[1]),
        readBody<Evidence[]>(responses[2]),
      ]);
      setCustomers(nextCustomers);
      setRequests(nextRequests);
      setEvidence(nextEvidence);
      setSelectedCustomerId((current) => current && nextCustomers.some((customer) => customer.id === current) ? current : nextCustomers[0]?.id ?? null);
      setNotice(null);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        const message = error instanceof Error ? error.message : "Customer evidence could not be loaded.";
        setNotice({ message, tone: "error" });
        announce(message);
      }
    } finally {
      setLoading(false);
    }
  }, [announce]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void load(controller.signal); }, 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load]);

  const selectedCustomer = useMemo(() => customers.find((customer) => customer.id === selectedCustomerId) ?? null, [customers, selectedCustomerId]);
  const visibleRequests = useMemo(() => requests.filter((request) => !selectedCustomerId || request.customerId === selectedCustomerId), [requests, selectedCustomerId]);
  const visibleEvidence = useMemo(() => evidence.filter((item) => !selectedCustomerId || item.customerId === selectedCustomerId), [evidence, selectedCustomerId]);

  const submit = async (kind: "customer" | "request" | "evidence") => {
    setBusy(kind);
    try {
      let endpoint = "";
      let payload: Record<string, unknown> = {};
      if (kind === "customer") {
        if (!customerName.trim()) throw new Error("Customer name is required.");
        endpoint = "/api/v1/customers";
        payload = { name: customerName.trim(), segment: customerSegment.trim() || undefined, consentClass: customerConsent, retentionUntil: customerRetention ? `${customerRetention}T23:59:59.000Z` : undefined };
      } else if (kind === "request") {
        if (!selectedCustomerId) throw new Error("Select a customer before recording a request.");
        if (!requestTitle.trim()) throw new Error("Request title is required.");
        endpoint = "/api/v1/customer-requests";
        payload = { customerId: selectedCustomerId, title: requestTitle.trim(), quote: requestQuote.trim() || undefined, sourceSystem: requestSource.trim() || "manual" };
      } else {
        if (!evidenceQuote.trim()) throw new Error("Evidence quote is required.");
        endpoint = "/api/v1/customer-evidence";
        payload = { customerId: selectedCustomerId ?? undefined, kind: evidenceKind.trim() || "customer_request", quote: evidenceQuote.trim(), sourceUrl: evidenceSourceUrl.trim() || undefined, sensitivity: evidenceSensitivity, confidence: evidenceConfidence };
      }
      await readBody<unknown>(await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify(payload) }));
      setComposer(null);
      setCustomerName(""); setCustomerSegment(""); setCustomerRetention(""); setRequestTitle(""); setRequestQuote(""); setEvidenceQuote(""); setEvidenceSourceUrl("");
      await load();
      announce(kind === "customer" ? "Customer record created." : kind === "request" ? "Customer request recorded." : "Evidence captured for review.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The record could not be created.";
      setNotice({ message, tone: "error" });
      announce(message);
    } finally {
      setBusy(null);
    }
  };

  return <div className="page page-wide">
    <header className="page-header">
      <div className="page-heading"><div className="eyebrow">Product evidence · manager access</div><h1>Customer evidence</h1><p>Capture consent-scoped requests and source quotes so product decisions remain traceable from customer signal to delivery work.</p></div>
      <div className="header-actions"><Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button><Button size="sm" onClick={() => setComposer("customer")}><Plus size={13} /> Add customer</Button></div>
    </header>
    {notice && <div role={notice.tone === "error" ? "alert" : "status"} className="flow-error"><ShieldCheck size={14} />{notice.message}<button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}><X size={14} /></button></div>}
    <div className="metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}><div className="metric-card"><div className="metric-label"><Users size={14} /> Customers</div><div className="metric-value">{customers.length}</div><div className="metric-foot">Consent classification required</div></div><div className="metric-card"><div className="metric-label"><MessageSquare size={14} /> Requests</div><div className="metric-value">{requests.length}</div><div className="metric-foot">Source-linked product demand</div></div><div className="metric-card"><div className="metric-label"><FileText size={14} /> Evidence</div><div className="metric-value">{evidence.length}</div><div className="metric-foot">Reviewable quotes and provenance</div></div></div>
    <div style={{ display: "grid", gridTemplateColumns: "minmax(250px, .72fr) minmax(0, 1.6fr)", gap: 14, alignItems: "start" }}>
      <section className="panel"><div className="panel-header"><h2>Customers</h2><span>{customers.length}</span></div>{loading && !customers.length ? <div className="empty-settings">Loading customer records…</div> : customers.length ? <div>{customers.map((customer) => <button key={customer.id} type="button" onClick={() => setSelectedCustomerId(customer.id)} aria-pressed={selectedCustomerId === customer.id} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 4, width: "100%", textAlign: "left", padding: "13px 15px", border: 0, borderTop: "1px solid var(--border)", background: selectedCustomerId === customer.id ? "var(--accent-soft)" : "white", color: "inherit" }}><span><strong style={{ display: "block", fontSize: 12 }}>{customer.name}</strong><small style={{ display: "block", color: "var(--muted)", marginTop: 3 }}>{customer.segment || "Unsegmented"}</small></span><span style={{ textAlign: "right" }}><small className="label">{consentLabel[customer.consentClass]}</small><small style={{ display: "block", color: "var(--faint)", marginTop: 4 }}>Retain {dateLabel(customer.retentionUntil)}</small></span></button>)}</div> : <div className="empty-settings"><Users size={22} /><strong>No customer records</strong><p>Add a consent classification before capturing customer evidence.</p></div>}<div style={{ padding: 12, borderTop: "1px solid var(--border)" }}><Button variant="secondary" size="sm" onClick={() => setComposer("customer")}><Plus size={13} /> Add customer</Button></div></section>
      <div style={{ display: "grid", gap: 14 }}><section className="panel"><div className="panel-header"><div><h2>{selectedCustomer ? `${selectedCustomer.name} · requests` : "Customer requests"}</h2><span>{selectedCustomer ? "Selected customer" : "All authorized records"}</span></div><Button variant="secondary" size="sm" onClick={() => setComposer("request")} disabled={!selectedCustomerId}><Plus size={13} /> Request</Button></div>{visibleRequests.length ? <div>{visibleRequests.map((request) => <article className="activity-row" key={request.id} style={{ padding: "12px 16px", borderTop: "1px solid var(--border)" }}><span className="activity-dot" /><span style={{ minWidth: 0, flex: 1 }}><strong style={{ color: "var(--text)", display: "block", fontSize: 12 }}>{request.title}</strong><small style={{ display: "block", marginTop: 3 }}>{request.quote || "No quote captured."}</small><small style={{ display: "block", marginTop: 4, color: "var(--faint)" }}>{request.sourceSystem}{request.sourceExternalId ? ` · ${request.sourceExternalId}` : ""} · {request.status} · {dateLabel(request.createdAt)}</small></span></article>)}</div> : <div className="empty-settings"><MessageSquare size={22} /><strong>{selectedCustomer ? "No requests for this customer" : "No customer requests"}</strong><p>Requests retain source system and optional quote provenance.</p></div>}</section>
      <section className="panel"><div className="panel-header"><div><h2>{selectedCustomer ? `${selectedCustomer.name} · evidence` : "Evidence ledger"}</h2><span>Quotes are retained with sensitivity and review status</span></div><Button size="sm" onClick={() => setComposer("evidence")}><Plus size={13} /> Capture evidence</Button></div>{visibleEvidence.length ? <div>{visibleEvidence.map((item) => <article className="activity-row" key={item.id} style={{ padding: "12px 16px", borderTop: "1px solid var(--border)" }}><span className="activity-dot" style={{ background: item.sensitivity === "restricted" ? "#dc2626" : item.sensitivity === "customer_approved" ? "#16845b" : "var(--accent)" }} /><span style={{ minWidth: 0, flex: 1 }}><strong style={{ color: "var(--text)", display: "block", fontSize: 12 }}>{item.kind.replaceAll("_", " ")}</strong><small style={{ display: "block", marginTop: 3, lineHeight: 1.5 }}>{item.quote}</small><small style={{ display: "block", marginTop: 4, color: "var(--faint)" }}>{consentLabel[item.sensitivity]} · {item.reviewStatus} · {item.confidence ?? "—"}% confidence · {dateLabel(item.createdAt)}{item.sourceUrl ? <>{" · "}<a href={item.sourceUrl} target="_blank" rel="noreferrer">Source</a></> : null}</small></span></article>)}</div> : <div className="empty-settings"><FileText size={22} /><strong>{selectedCustomer ? "No evidence for this customer" : "No evidence captured"}</strong><p>Capture an exact quote and classify its sensitivity before using it in a product decision.</p></div>}</section></div>
    </div>
    {composer && <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setComposer(null)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="evidence-composer-title"><header className="modal-header"><MessageSquare size={16} /><h2 id="evidence-composer-title">{composer === "customer" ? "Add customer" : composer === "request" ? "Record customer request" : "Capture customer evidence"}<button type="button" className="icon-button" onClick={() => setComposer(null)} aria-label="Close"><X size={16} /></button></h2></header><div className="modal-body">{composer === "customer" ? <><label>Customer name<input className="field" value={customerName} onChange={(event) => setCustomerName(event.target.value)} autoFocus /></label><label>Segment<input className="field" value={customerSegment} onChange={(event) => setCustomerSegment(event.target.value)} placeholder="Enterprise, self-serve…" /></label><div className="form-row"><label>Consent class<select className="field" value={customerConsent} onChange={(event) => setCustomerConsent(event.target.value as Customer["consentClass"])}><option value="internal">Internal</option><option value="customer_approved">Customer approved</option><option value="restricted">Restricted</option></select></label><label>Retention until<input className="field" type="date" value={customerRetention} onChange={(event) => setCustomerRetention(event.target.value)} /></label></div></> : composer === "request" ? <><label>Customer<select className="field" value={selectedCustomerId ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label><label>Request title<input className="field" value={requestTitle} onChange={(event) => setRequestTitle(event.target.value)} autoFocus /></label><label>Source system<input className="field" value={requestSource} onChange={(event) => setRequestSource(event.target.value)} /></label><label>Quote<textarea className="field" rows={4} value={requestQuote} onChange={(event) => setRequestQuote(event.target.value)} placeholder="Exact customer wording, if available" /></label></> : <><label>Customer<select className="field" value={selectedCustomerId ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}><option value="">Workspace-level evidence</option>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label><div className="form-row"><label>Evidence kind<input className="field" value={evidenceKind} onChange={(event) => setEvidenceKind(event.target.value)} /></label><label>Sensitivity<select className="field" value={evidenceSensitivity} onChange={(event) => setEvidenceSensitivity(event.target.value as Evidence["sensitivity"])}><option value="internal">Internal</option><option value="customer_approved">Customer approved</option><option value="restricted">Restricted</option></select></label></div><label>Exact quote<textarea className="field" rows={5} value={evidenceQuote} onChange={(event) => setEvidenceQuote(event.target.value)} autoFocus placeholder="Keep the source wording and avoid inferred claims." /></label><div className="form-row"><label>Source URL<input className="field" type="url" value={evidenceSourceUrl} onChange={(event) => setEvidenceSourceUrl(event.target.value)} placeholder="https://…" /></label><label>Confidence<input className="field" type="number" min={0} max={100} value={evidenceConfidence} onChange={(event) => setEvidenceConfidence(Number(event.target.value))} /></label></div></>}</div><footer className="modal-footer"><span className="property-hint">The mutation is audited and idempotent.</span><Button variant="ghost" onClick={() => setComposer(null)}>Cancel</Button><Button onClick={() => void submit(composer)} disabled={busy !== null}>{busy ? "Saving…" : composer === "customer" ? "Create customer" : composer === "request" ? "Record request" : "Capture evidence"}</Button></footer></section></div>}
  </div>;
}
