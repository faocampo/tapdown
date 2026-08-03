"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, FileText, GitMerge, MessageSquare, Plus, RefreshCw, ShieldCheck, Sparkles, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDialogFocus } from "@/components/ui/dialog-focus";
import type { CustomerTheme } from "@/modules/evidence/application/customer-insight-schemas";

type ConsentClass = "internal" | "customer_approved" | "restricted";
type RetentionClass = "standard" | "extended" | "legal_hold";
type ReviewDecision = "accepted" | "rejected";
type TargetType = "issue" | "project" | "saved_view" | "customer_request" | "customer" | "opportunity";

type Customer = {
  id: string;
  name: string;
  segment?: string | null;
  consentClass: ConsentClass;
  retentionClass: RetentionClass;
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
  sensitivity: ConsentClass;
  retentionUntil?: string | null;
  valueScore?: number | null;
  riskScore?: number | null;
  status: string;
  linkedIssueId?: string | null;
  linkedProjectId?: string | null;
  createdAt: string;
};

type EvidenceLink = { id: string; targetType: TargetType; targetId: string };
type Evidence = {
  id: string;
  customerId?: string | null;
  requestId?: string | null;
  kind: string;
  quote: string | null;
  sourceUrl?: string | null;
  sourceSystem: string;
  sourceExternalId?: string | null;
  sensitivity: ConsentClass;
  retentionUntil?: string | null;
  modelVersion?: string | null;
  extractorVersion?: string | null;
  promptReference?: string | null;
  inputReferences?: string[];
  confidence?: number | null;
  reviewStatus: "proposed" | ReviewDecision;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  reviewReason?: string | null;
  redacted?: boolean;
  privacyReason?: string | null;
  links: EvidenceLink[];
  createdAt: string;
  updatedAt: string;
};

type Project = { id: string; name: string };
type SavedView = { id: string; name: string };
type Notice = { message: string; tone: "error" | "info" } | null;
type ReviewTarget = { kind: "evidence" | "theme"; id: string; decision: ReviewDecision; label: string } | null;

const consentLabel: Record<ConsentClass, string> = {
  internal: "Internal",
  customer_approved: "Customer approved",
  restricted: "Restricted",
};

const retentionLabel: Record<RetentionClass, string> = {
  standard: "Standard",
  extended: "Extended",
  legal_hold: "Legal hold",
};

function dateLabel(value?: string | null) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(value)) : "—";
}

function dateTimeLabel(value?: string | null) {
  return value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—";
}

function dateTimeInput(value: string) {
  return value ? `${value}T23:59:59.000Z` : undefined;
}

async function readBody<T>(response: Response) {
  const body = await response.json() as { data?: T; error?: { message?: string } };
  if (!response.ok || body.data === undefined) throw new Error(body.error?.message ?? "The request could not be completed.");
  return body.data;
}

function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialogRef = useDialogFocus<HTMLElement>(closeButton);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return (
    <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section ref={dialogRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="customer-evidence-dialog-title">
        <header className="modal-header">
          <MessageSquare size={16} />
          <h2 id="customer-evidence-dialog-title">{title}</h2>
          <button ref={closeButton} type="button" className="icon-button" onClick={onClose} aria-label={`Close ${title}`}><X size={16} /></button>
        </header>
        <div className="modal-body">{children}</div>
        <footer className="modal-footer">{footer}</footer>
      </section>
    </div>
  );
}

export function CustomerEvidenceView({ announce }: { announce: (message: string) => void }) {
  const searchParams = useSearchParams();
  const requestedEvidenceId = searchParams.get("evidence");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [themes, setThemes] = useState<CustomerTheme[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [views, setViews] = useState<SavedView[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [composer, setComposer] = useState<"customer" | "request" | "evidence" | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget>(null);
  const [reviewReason, setReviewReason] = useState("");

  const [customerName, setCustomerName] = useState("");
  const [customerSegment, setCustomerSegment] = useState("");
  const [customerConsent, setCustomerConsent] = useState<ConsentClass>("internal");
  const [customerRetentionClass, setCustomerRetentionClass] = useState<RetentionClass>("standard");
  const [customerRetention, setCustomerRetention] = useState("");

  const [requestTitle, setRequestTitle] = useState("");
  const [requestQuote, setRequestQuote] = useState("");
  const [requestSource, setRequestSource] = useState("manual");
  const [requestSourceId, setRequestSourceId] = useState("");
  const [requestSensitivity, setRequestSensitivity] = useState<ConsentClass>("internal");
  const [requestRetention, setRequestRetention] = useState("");
  const [requestValue, setRequestValue] = useState(50);
  const [requestRisk, setRequestRisk] = useState(50);
  const [requestProjectId, setRequestProjectId] = useState("");

  const [evidenceRequestId, setEvidenceRequestId] = useState("");
  const [evidenceKind, setEvidenceKind] = useState("customer_request");
  const [evidenceQuote, setEvidenceQuote] = useState("");
  const [evidenceSensitivity, setEvidenceSensitivity] = useState<ConsentClass>("internal");
  const [evidenceRetention, setEvidenceRetention] = useState("");
  const [evidenceSourceSystem, setEvidenceSourceSystem] = useState("manual");
  const [evidenceSourceId, setEvidenceSourceId] = useState("");
  const [evidenceSourceUrl, setEvidenceSourceUrl] = useState("");
  const [evidenceModel, setEvidenceModel] = useState("");
  const [evidenceExtractor, setEvidenceExtractor] = useState("human-v1");
  const [evidencePrompt, setEvidencePrompt] = useState("");
  const [evidenceInputs, setEvidenceInputs] = useState("");
  const [evidenceConfidence, setEvidenceConfidence] = useState(80);
  const [linkType, setLinkType] = useState<TargetType>("project");
  const [linkTargetId, setLinkTargetId] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const responses = await Promise.all([
        fetch("/api/v1/customers", { cache: "no-store", signal }),
        fetch("/api/v1/customer-requests", { cache: "no-store", signal }),
        fetch("/api/v1/customer-evidence", { cache: "no-store", signal }),
        fetch("/api/v1/customer-insights?includeInternal=true&reviewStatus=accepted&opportunityReviewStatus=proposed&pageSize=500", { cache: "no-store", signal }),
        fetch("/api/v1/projects?page%5Bsize%5D=100", { cache: "no-store", signal }),
        fetch("/api/v1/views?entity=issue", { cache: "no-store", signal }),
      ]);
      const [nextCustomers, nextRequests, nextEvidence, insightData, nextProjects, nextViews] = await Promise.all([
        readBody<Customer[]>(responses[0]),
        readBody<CustomerRequest[]>(responses[1]),
        readBody<Evidence[]>(responses[2]),
        readBody<{ themes: CustomerTheme[] }>(responses[3]),
        readBody<Project[]>(responses[4]),
        readBody<SavedView[]>(responses[5]),
      ]);
      setCustomers(nextCustomers);
      setRequests(nextRequests);
      setEvidence(nextEvidence);
      setThemes(insightData.themes);
      setProjects(nextProjects);
      setViews(nextViews);
      const requestedEvidence = requestedEvidenceId ? nextEvidence.find((item) => item.id === requestedEvidenceId) : null;
      setSelectedCustomerId((current) => requestedEvidence
        ? requestedEvidence.customerId ?? null
        : current && nextCustomers.some((customer) => customer.id === current)
          ? current
          : nextCustomers[0]?.id ?? null);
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
  }, [announce, requestedEvidenceId]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { void load(controller.signal); }, 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [load]);

  useEffect(() => {
    if (!requestedEvidenceId || loading) return;
    const target = document.getElementById(`customer-evidence-${requestedEvidenceId}`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
    target?.focus({ preventScroll: true });
  }, [loading, requestedEvidenceId]);

  const selectedCustomer = useMemo(() => customers.find((customer) => customer.id === selectedCustomerId) ?? null, [customers, selectedCustomerId]);
  const visibleRequests = useMemo(() => requests.filter((request) => !selectedCustomerId || request.customerId === selectedCustomerId), [requests, selectedCustomerId]);
  const visibleEvidence = useMemo(() => evidence.filter((item) => !selectedCustomerId || item.customerId === selectedCustomerId), [evidence, selectedCustomerId]);

  const targetOptions = useMemo(() => {
    if (linkType === "project") return projects;
    if (linkType === "saved_view") return views;
    if (linkType === "customer") return customers;
    if (linkType === "customer_request") return requests.map((request) => ({ id: request.id, name: request.title }));
    if (linkType === "opportunity") return themes.map((theme) => ({ id: theme.id, name: theme.title }));
    return [];
  }, [customers, linkType, projects, requests, themes, views]);

  const resetComposer = () => {
    setComposer(null);
    setCustomerName("");
    setCustomerSegment("");
    setCustomerRetention("");
    setRequestTitle("");
    setRequestQuote("");
    setRequestSourceId("");
    setRequestRetention("");
    setEvidenceRequestId("");
    setEvidenceQuote("");
    setEvidenceRetention("");
    setEvidenceSourceId("");
    setEvidenceSourceUrl("");
    setEvidenceModel("");
    setEvidencePrompt("");
    setEvidenceInputs("");
    setLinkTargetId("");
  };

  const mutate = async (endpoint: string, method: "POST" | "PATCH", payload: unknown) => {
    return readBody<unknown>(await fetch(endpoint, {
      method,
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(payload),
    }));
  };

  const submit = async (kind: "customer" | "request" | "evidence") => {
    setBusy(kind);
    try {
      if (kind === "customer") {
        if (!customerName.trim()) throw new Error("Customer name is required.");
        await mutate("/api/v1/customers", "POST", {
          name: customerName.trim(),
          segment: customerSegment.trim() || undefined,
          consentClass: customerConsent,
          retentionClass: customerRetentionClass,
          retentionUntil: dateTimeInput(customerRetention),
        });
      } else if (kind === "request") {
        if (!selectedCustomerId) throw new Error("Select a customer before recording a request.");
        if (!requestTitle.trim()) throw new Error("Request title is required.");
        await mutate("/api/v1/customer-requests", "POST", {
          customerId: selectedCustomerId,
          title: requestTitle.trim(),
          quote: requestQuote.trim() || undefined,
          sourceSystem: requestSource.trim() || "manual",
          sourceExternalId: requestSourceId.trim() || undefined,
          sensitivity: requestSensitivity,
          retentionUntil: dateTimeInput(requestRetention),
          valueScore: requestValue,
          riskScore: requestRisk,
          linkedProjectId: requestProjectId || undefined,
        });
      } else {
        if (!evidenceQuote.trim()) throw new Error("Evidence quote is required.");
        await mutate("/api/v1/customer-evidence", "POST", {
          customerId: selectedCustomerId ?? undefined,
          requestId: evidenceRequestId || undefined,
          kind: evidenceKind.trim() || "customer_request",
          quote: evidenceQuote.trim(),
          sourceUrl: evidenceSourceUrl.trim() || undefined,
          sourceSystem: evidenceSourceSystem.trim() || "manual",
          sourceExternalId: evidenceSourceId.trim() || undefined,
          sensitivity: evidenceSensitivity,
          retentionUntil: dateTimeInput(evidenceRetention),
          modelVersion: evidenceModel.trim() || undefined,
          extractorVersion: evidenceExtractor.trim() || undefined,
          promptReference: evidencePrompt.trim() || undefined,
          inputReferences: evidenceInputs.split("\n").map((value) => value.trim()).filter(Boolean),
          confidence: evidenceConfidence,
          links: linkTargetId ? [{ targetType: linkType, targetId: linkTargetId }] : [],
        });
      }
      resetComposer();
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

  const aggregateThemes = async () => {
    setBusy("aggregate");
    try {
      const acceptedIds = visibleEvidence
        .filter((item) => item.reviewStatus === "accepted" && item.sensitivity !== "restricted" && !item.redacted)
        .map((item) => item.id);
      await mutate("/api/v1/customer-insights/aggregate", "POST", {
        evidenceIds: acceptedIds,
        modelVersion: "curve-keyword-cluster-v1",
        extractorVersion: "curve-evidence-extractor-v1",
        promptReference: "builtin:customer-theme-v1",
        inputReferences: [`customer:${selectedCustomerId ?? "workspace"}`],
      });
      await load();
      announce("Reviewable themes generated from the selected eligible evidence.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Themes could not be generated.";
      setNotice({ message, tone: "error" });
      announce(message);
    } finally {
      setBusy(null);
    }
  };

  const submitReview = async () => {
    if (!reviewTarget || !reviewReason.trim()) {
      announce("A review reason is required.");
      return;
    }
    setBusy("review");
    try {
      const endpoint = reviewTarget.kind === "evidence"
        ? `/api/v1/customer-evidence/${reviewTarget.id}`
        : `/api/v1/customer-insights/${reviewTarget.id}`;
      await mutate(endpoint, "PATCH", { decision: reviewTarget.decision, reason: reviewReason.trim() });
      setReviewTarget(null);
      setReviewReason("");
      await load();
      announce(`${reviewTarget.kind === "evidence" ? "Evidence" : "Theme"} ${reviewTarget.decision}.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The review could not be recorded.";
      setNotice({ message, tone: "error" });
      announce(message);
    } finally {
      setBusy(null);
    }
  };

  const openReview = (kind: "evidence" | "theme", id: string, label: string, decision: ReviewDecision) => {
    setReviewReason("");
    setReviewTarget({ kind, id, label, decision });
  };

  return (
    <div className="page page-wide">
      <header className="page-header">
        <div className="page-heading">
          <div className="eyebrow">Product evidence · manager access</div>
          <h1>Customer evidence</h1>
          <p>Capture consent-scoped requests, verify exact source quotes, and review deterministic themes before they reach product context.</p>
        </div>
        <div className="header-actions">
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}><RefreshCw size={13} /> Refresh</Button>
          <Button variant="secondary" size="sm" onClick={() => void aggregateThemes()} disabled={busy !== null || !visibleEvidence.some((item) => item.reviewStatus === "accepted" && item.sensitivity !== "restricted" && !item.redacted)}><Sparkles size={13} /> Generate themes</Button>
          <Button size="sm" onClick={() => setComposer("customer")}><Plus size={13} /> Add customer</Button>
        </div>
      </header>

      {notice && <div role={notice.tone === "error" ? "alert" : "status"} className="flow-error"><ShieldCheck size={14} />{notice.message}<button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setNotice(null)}><X size={14} /></button></div>}

      <div className="metric-grid" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
        <div className="metric-card"><div className="metric-label"><Users size={14} /> Customers</div><div className="metric-value">{customers.length}</div><div className="metric-foot">Consent and retention governed</div></div>
        <div className="metric-card"><div className="metric-label"><MessageSquare size={14} /> Requests</div><div className="metric-value">{requests.length}</div><div className="metric-foot">Value and risk classified</div></div>
        <div className="metric-card"><div className="metric-label"><FileText size={14} /> Evidence</div><div className="metric-value">{evidence.length}</div><div className="metric-foot">{evidence.filter((item) => item.reviewStatus === "proposed").length} awaiting review</div></div>
        <div className="metric-card"><div className="metric-label"><GitMerge size={14} /> Themes</div><div className="metric-value">{themes.length}</div><div className="metric-foot">Deterministic candidates</div></div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "minmax(250px, .72fr) minmax(0, 1.6fr)", gap: 14, alignItems: "start" }}>
        <section className="panel" aria-labelledby="customer-ledger-title">
          <div className="panel-header"><div><h2 id="customer-ledger-title">Customers</h2><span>{customers.length} authorized records</span></div></div>
          {loading && !customers.length ? <div className="empty-settings">Loading customer records…</div> : customers.length ? (
            <div>{customers.map((customer) => (
              <button key={customer.id} type="button" onClick={() => setSelectedCustomerId(customer.id)} aria-pressed={selectedCustomerId === customer.id} style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 4, width: "100%", textAlign: "left", padding: "13px 15px", border: 0, borderTop: "1px solid var(--border)", background: selectedCustomerId === customer.id ? "var(--accent-soft)" : "white", color: "inherit" }}>
                <span><strong style={{ display: "block", fontSize: 12 }}>{customer.name}</strong><small style={{ display: "block", color: "var(--faint)", marginTop: 3 }}>{customer.segment || "Unsegmented"}</small></span>
                <span style={{ textAlign: "right" }}><small className="label" style={{ color: "var(--faint)" }}>{consentLabel[customer.consentClass]}</small><small style={{ display: "block", color: "var(--faint)", marginTop: 4 }}>{retentionLabel[customer.retentionClass]} · {dateLabel(customer.retentionUntil)}</small></span>
              </button>
            ))}</div>
          ) : <div className="empty-settings"><Users size={22} /><strong>No customer records</strong><p>Add consent and retention rules before capturing customer evidence.</p></div>}
          <div style={{ padding: 12, borderTop: "1px solid var(--border)" }}><Button variant="secondary" size="sm" onClick={() => setComposer("customer")}><Plus size={13} /> Add customer</Button></div>
        </section>

        <div style={{ display: "grid", gap: 14 }}>
          <section className="panel" aria-labelledby="customer-requests-title">
            <div className="panel-header"><div><h2 id="customer-requests-title">{selectedCustomer ? `${selectedCustomer.name} · requests` : "Customer requests"}</h2><span>Source, value, risk, and work association</span></div><Button variant="secondary" size="sm" onClick={() => setComposer("request")} disabled={!selectedCustomerId}><Plus size={13} /> Request</Button></div>
            {visibleRequests.length ? <div>{visibleRequests.map((request) => (
              <article className="activity-row" key={request.id} style={{ padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
                <span className="activity-dot" />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong style={{ color: "var(--text)", display: "block", fontSize: 12 }}>{request.title}</strong>
                  <small style={{ display: "block", marginTop: 3 }}>{request.quote || "No quote captured."}</small>
                  <small style={{ display: "block", marginTop: 4, color: "var(--faint)" }}>{request.sourceSystem}{request.sourceExternalId ? ` · ${request.sourceExternalId}` : ""} · {consentLabel[request.sensitivity]} · value {request.valueScore ?? "—"} · risk {request.riskScore ?? "—"} · {dateLabel(request.createdAt)}</small>
                  {(request.linkedProjectId || request.linkedIssueId) && <small style={{ display: "block", marginTop: 3, color: "var(--muted)" }}>Linked to {request.linkedProjectId ? `project ${request.linkedProjectId}` : `issue ${request.linkedIssueId}`}</small>}
                </span>
              </article>
            ))}</div> : <div className="empty-settings"><MessageSquare size={22} /><strong>{selectedCustomer ? "No requests for this customer" : "No customer requests"}</strong><p>Requests retain exact source provenance and product value/risk classification.</p></div>}
          </section>

          <section className="panel" aria-labelledby="evidence-ledger-title">
            <div className="panel-header"><div><h2 id="evidence-ledger-title">{selectedCustomer ? `${selectedCustomer.name} · evidence` : "Evidence ledger"}</h2><span>Exact quotes, source identity, typed links, and human review</span></div><Button size="sm" onClick={() => setComposer("evidence")}><Plus size={13} /> Capture evidence</Button></div>
            {visibleEvidence.length ? <div>{visibleEvidence.map((item) => (
              <article id={`customer-evidence-${item.id}`} tabIndex={-1} aria-current={requestedEvidenceId === item.id ? "true" : undefined} className="activity-row" key={item.id} style={{ padding: "12px 16px", borderTop: "1px solid var(--border)", outline: requestedEvidenceId === item.id ? "2px solid var(--accent)" : undefined, outlineOffset: -2 }}>
                <span className="activity-dot" style={{ background: item.sensitivity === "restricted" ? "#dc2626" : item.sensitivity === "customer_approved" ? "#16845b" : "var(--accent)" }} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong style={{ color: "var(--text)", display: "block", fontSize: 12 }}>{item.kind.replaceAll("_", " ")}</strong>
                  <small style={{ display: "block", marginTop: 3, lineHeight: 1.5 }}>{item.quote ?? `Quote redacted: ${item.privacyReason ?? "retention policy"}`}</small>
                  <small style={{ display: "block", marginTop: 4, color: "var(--faint)" }}>{consentLabel[item.sensitivity]} · {item.reviewStatus} · {item.confidence ?? "—"}% · {item.sourceSystem}{item.sourceExternalId ? `:${item.sourceExternalId}` : ""} · {dateLabel(item.createdAt)}</small>
                  {item.links.length > 0 && <small style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>Links: {item.links.map((link) => `${link.targetType.replace("_", " ")}:${link.targetId}`).join(", ")}</small>}
                  {(item.modelVersion || item.extractorVersion || item.promptReference) && <small style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>Provenance: {item.modelVersion ?? "no model"} · {item.extractorVersion ?? "manual"} · {item.promptReference ?? "no prompt"}</small>}
                  {item.reviewedAt && <small style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>Reviewed {dateTimeLabel(item.reviewedAt)} by {item.reviewedBy ?? "unknown"}: {item.reviewReason}</small>}
                  {item.sourceUrl && <small style={{ display: "block", marginTop: 4 }}><a href={item.sourceUrl} target="_blank" rel="noreferrer">Open source</a></small>}
                </span>
                <span style={{ display: "flex", gap: 4, alignSelf: "center" }}>
                  <Button variant="ghost" size="sm" onClick={() => openReview("evidence", item.id, item.kind, "accepted")} disabled={item.redacted}><Check size={13} /> Accept</Button>
                  <Button variant="ghost" size="sm" onClick={() => openReview("evidence", item.id, item.kind, "rejected")}><X size={13} /> Reject</Button>
                </span>
              </article>
            ))}</div> : <div className="empty-settings"><FileText size={22} /><strong>{selectedCustomer ? "No evidence for this customer" : "No evidence captured"}</strong><p>Capture an exact quote and classify its sensitivity before using it in a product decision.</p></div>}
          </section>

          <section className="panel" aria-labelledby="theme-review-title">
            <div className="panel-header"><div><h2 id="theme-review-title">Theme review</h2><span>Frozen dataset, extractor, prompt, confidence, and human decision</span></div><Button variant="secondary" size="sm" onClick={() => void aggregateThemes()} disabled={busy !== null}><Sparkles size={13} /> Generate</Button></div>
            {themes.length ? <div>{themes.map((theme) => (
              <article className="activity-row" key={theme.id} style={{ padding: "12px 16px", borderTop: "1px solid var(--border)" }}>
                <span className="activity-dot" style={{ background: "var(--accent)" }} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <strong style={{ color: "var(--text)", display: "block", fontSize: 12 }}>{theme.title}</strong>
                  <small style={{ display: "block", marginTop: 3 }}>{theme.description}</small>
                  <small style={{ display: "block", marginTop: 4, color: "var(--faint)" }}>{theme.evidenceIds.length} evidence · {theme.confidence ?? "—"}% · {theme.reviewStatus} · dataset {theme.datasetVersion.slice(0, 12)}</small>
                  <small style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>{theme.modelVersion} · {theme.extractorVersion ?? "no extractor"} · {theme.promptReference ?? "no prompt"}</small>
                  {theme.reviewedAt && <small style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>Reviewed {dateTimeLabel(theme.reviewedAt)} by {theme.reviewedBy ?? "unknown"}: {theme.reviewReason}</small>}
                </span>
                <span style={{ display: "flex", gap: 4, alignSelf: "center" }}>
                  <Button variant="ghost" size="sm" onClick={() => openReview("theme", theme.id, theme.title, "accepted")}><Check size={13} /> Accept</Button>
                  <Button variant="ghost" size="sm" onClick={() => openReview("theme", theme.id, theme.title, "rejected")}><X size={13} /> Reject</Button>
                </span>
              </article>
            ))}</div> : <div className="empty-settings"><GitMerge size={22} /><strong>No proposed themes</strong><p>Accept eligible evidence, then generate deterministic candidates for human review.</p></div>}
          </section>
        </div>
      </div>

      {composer === "customer" && <Modal title="Add customer" onClose={resetComposer} footer={<><span className="property-hint">Consent and retention policy are mandatory.</span><Button variant="ghost" onClick={resetComposer}>Cancel</Button><Button onClick={() => void submit("customer")} disabled={busy !== null}>{busy ? "Saving…" : "Create customer"}</Button></>}>
        <label>Customer name<input className="field" value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
        <label>Segment<input className="field" value={customerSegment} onChange={(event) => setCustomerSegment(event.target.value)} placeholder="Enterprise, self-serve…" /></label>
        <div className="form-row">
          <label>Consent class<select className="field" value={customerConsent} onChange={(event) => setCustomerConsent(event.target.value as ConsentClass)}><option value="internal">Internal</option><option value="customer_approved">Customer approved</option><option value="restricted">Restricted</option></select></label>
          <label>Retention class<select className="field" value={customerRetentionClass} onChange={(event) => setCustomerRetentionClass(event.target.value as RetentionClass)}><option value="standard">Standard</option><option value="extended">Extended</option><option value="legal_hold">Legal hold</option></select></label>
          <label>Retention until<input className="field" type="date" value={customerRetention} onChange={(event) => setCustomerRetention(event.target.value)} /></label>
        </div>
      </Modal>}

      {composer === "request" && <Modal title="Record customer request" onClose={resetComposer} footer={<><span className="property-hint">The source, value, risk, and work link remain reproducible.</span><Button variant="ghost" onClick={resetComposer}>Cancel</Button><Button onClick={() => void submit("request")} disabled={busy !== null}>{busy ? "Saving…" : "Record request"}</Button></>}>
        <label>Customer<select className="field" value={selectedCustomerId ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label>
        <label>Request title<input className="field" value={requestTitle} onChange={(event) => setRequestTitle(event.target.value)} /></label>
        <label>Exact quote<textarea className="field" rows={4} value={requestQuote} onChange={(event) => setRequestQuote(event.target.value)} /></label>
        <div className="form-row">
          <label>Source system<input className="field" value={requestSource} onChange={(event) => setRequestSource(event.target.value)} /></label>
          <label>Source ID<input className="field" value={requestSourceId} onChange={(event) => setRequestSourceId(event.target.value)} /></label>
          <label>Sensitivity<select className="field" value={requestSensitivity} onChange={(event) => setRequestSensitivity(event.target.value as ConsentClass)}><option value="internal">Internal</option><option value="customer_approved">Customer approved</option><option value="restricted">Restricted</option></select></label>
        </div>
        <div className="form-row">
          <label>Value score<input className="field" type="number" min={0} max={100} value={requestValue} onChange={(event) => setRequestValue(Number(event.target.value))} /></label>
          <label>Risk score<input className="field" type="number" min={0} max={100} value={requestRisk} onChange={(event) => setRequestRisk(Number(event.target.value))} /></label>
          <label>Retention until<input className="field" type="date" value={requestRetention} onChange={(event) => setRequestRetention(event.target.value)} /></label>
        </div>
        <label>Linked project<select className="field" value={requestProjectId} onChange={(event) => setRequestProjectId(event.target.value)}><option value="">No project</option>{projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}</select></label>
      </Modal>}

      {composer === "evidence" && <Modal title="Capture customer evidence" onClose={resetComposer} footer={<><span className="property-hint">Evidence remains proposed until a manager records a reasoned decision.</span><Button variant="ghost" onClick={resetComposer}>Cancel</Button><Button onClick={() => void submit("evidence")} disabled={busy !== null}>{busy ? "Saving…" : "Capture evidence"}</Button></>}>
        <div className="form-row">
          <label>Customer<select className="field" value={selectedCustomerId ?? ""} onChange={(event) => setSelectedCustomerId(event.target.value)}><option value="">Workspace-level evidence</option>{customers.map((customer) => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label>
          <label>Customer request<select className="field" value={evidenceRequestId} onChange={(event) => setEvidenceRequestId(event.target.value)}><option value="">No request</option>{visibleRequests.map((request) => <option value={request.id} key={request.id}>{request.title}</option>)}</select></label>
        </div>
        <div className="form-row">
          <label>Evidence kind<input className="field" value={evidenceKind} onChange={(event) => setEvidenceKind(event.target.value)} /></label>
          <label>Sensitivity<select className="field" value={evidenceSensitivity} onChange={(event) => setEvidenceSensitivity(event.target.value as ConsentClass)}><option value="internal">Internal</option><option value="customer_approved">Customer approved</option><option value="restricted">Restricted</option></select></label>
          <label>Confidence<input className="field" type="number" min={0} max={100} value={evidenceConfidence} onChange={(event) => setEvidenceConfidence(Number(event.target.value))} /></label>
        </div>
        <label>Exact quote<textarea className="field" rows={5} value={evidenceQuote} onChange={(event) => setEvidenceQuote(event.target.value)} placeholder="Keep the source wording and avoid inferred claims." /></label>
        <div className="form-row">
          <label>Source system<input className="field" value={evidenceSourceSystem} onChange={(event) => setEvidenceSourceSystem(event.target.value)} /></label>
          <label>Source ID<input className="field" value={evidenceSourceId} onChange={(event) => setEvidenceSourceId(event.target.value)} /></label>
          <label>Source URL<input className="field" type="url" value={evidenceSourceUrl} onChange={(event) => setEvidenceSourceUrl(event.target.value)} /></label>
          <label>Retention until<input className="field" type="date" value={evidenceRetention} onChange={(event) => setEvidenceRetention(event.target.value)} /></label>
        </div>
        <div className="form-row">
          <label>Model version<input className="field" value={evidenceModel} onChange={(event) => setEvidenceModel(event.target.value)} /></label>
          <label>Extractor version<input className="field" value={evidenceExtractor} onChange={(event) => setEvidenceExtractor(event.target.value)} /></label>
          <label>Prompt reference<input className="field" value={evidencePrompt} onChange={(event) => setEvidencePrompt(event.target.value)} /></label>
        </div>
        <label>Input references, one per line<textarea className="field" rows={3} value={evidenceInputs} onChange={(event) => setEvidenceInputs(event.target.value)} /></label>
        <div className="form-row">
          <label>Link type<select className="field" value={linkType} onChange={(event) => { setLinkType(event.target.value as TargetType); setLinkTargetId(""); }}>{(["project", "saved_view", "issue", "customer_request", "customer", "opportunity"] as TargetType[]).map((value) => <option value={value} key={value}>{value.replace("_", " ")}</option>)}</select></label>
          {linkType === "issue"
            ? <label>Issue ID<input className="field" value={linkTargetId} onChange={(event) => setLinkTargetId(event.target.value)} /></label>
            : <label>Link target<select className="field" value={linkTargetId} onChange={(event) => setLinkTargetId(event.target.value)}><option value="">No link</option>{targetOptions.map((target) => <option value={target.id} key={target.id}>{target.name}</option>)}</select></label>}
        </div>
      </Modal>}

      {reviewTarget && <Modal title={`${reviewTarget.decision === "accepted" ? "Accept" : "Reject"} ${reviewTarget.kind}`} onClose={() => setReviewTarget(null)} footer={<><span className="property-hint">The decision and reason are immutable audit evidence.</span><Button variant="ghost" onClick={() => setReviewTarget(null)}>Cancel</Button><Button onClick={() => void submitReview()} disabled={busy !== null || !reviewReason.trim()}>{busy ? "Recording…" : "Record decision"}</Button></>}>
        <p className="property-hint">{reviewTarget.label}</p>
        <label>Review reason<textarea className="field" rows={4} value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} placeholder="Explain how the source and privacy classification were verified." /></label>
      </Modal>}
    </div>
  );
}
