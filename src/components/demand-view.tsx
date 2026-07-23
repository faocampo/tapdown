"use client";

import { useEffect, useMemo, useState } from "react";
import { Inbox, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/utils";
import type { Team } from "@/modules/work/domain/types";

type DemandItem = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  teamId?: string | null;
  classOfService: string;
  expectedValue?: number | null;
  risk?: number | null;
  dueDate?: string | null;
  snoozeUntil?: string | null;
  canonicalDemandId?: string | null;
  createdAt: string;
  rank: number;
  issueId?: string | null;
  linkedIssue?: { id: string; identifier: string; stateId: string; committedAt?: string | null } | null;
};

type DemandDetail = DemandItem & {
  source?: { provider: string; sourceUrl?: string | null; externalId?: string | null; capturedAt: string } | null;
  decisions: Array<{
    id: string;
    decision: Decision;
    reason: string;
    canonicalId?: string | null;
    targetIssueId?: string | null;
    snoozeUntil?: string | null;
    decidedAt: string;
    actor?: { displayName: string; email: string } | null;
  }>;
};

type Decision = "accepted" | "duplicate" | "declined" | "deferred" | "snoozed";

const statuses = ["new", "accepted", "deferred", "snoozed", "duplicate", "declined"] as const;

function dateTimeLocalValue(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function DemandView({ teams, announce }: { teams: Team[]; announce: (message: string) => void }) {
  const [items, setItems] = useState<DemandItem[]>([]);
  const [canonicalItems, setCanonicalItems] = useState<DemandItem[]>([]);
  const [canonicalLoading, setCanonicalLoading] = useState(false);
  const [status, setStatus] = useState("new");
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<DemandItem | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [reason, setReason] = useState("");
  const [bulkDecision, setBulkDecision] = useState<Decision | null>(null);
  const [selectedDecision, setSelectedDecision] = useState<Decision | null>(null);
  const [canonicalId, setCanonicalId] = useState("");
  const [snoozeUntil, setSnoozeUntil] = useState("");
  const [historyItem, setHistoryItem] = useState<DemandDetail | null>(null);
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetch(`/api/v1/demand?status=${encodeURIComponent(status)}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: DemandItem[]; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Demand could not be loaded.");
      if (active) {
        setItems(body.data ?? []);
        setSelectedIds(new Set());
      }
    }).catch((error) => {
      if (active) announce(error instanceof Error ? error.message : "Demand could not be loaded.");
    });
    return () => { active = false; };
  }, [announce, status]);

  useEffect(() => {
    if (selectedDecision !== "duplicate" || !selected) return;
    let active = true;
    void fetch("/api/v1/demand?status=accepted", { cache: "no-store" }).then(async (response) => {
      const body = await response.json() as { data?: DemandItem[]; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Canonical demand could not be loaded.");
      if (active) {
        setCanonicalItems((body.data ?? []).filter((candidate) =>
          candidate.id !== selected.id
          && (!selected.teamId || !candidate.teamId || candidate.teamId === selected.teamId)
        ));
      }
    }).catch((error) => {
      if (active) {
        setCanonicalItems([]);
        announce(error instanceof Error ? error.message : "Canonical demand could not be loaded.");
      }
    }).finally(() => {
      if (active) setCanonicalLoading(false);
    });
    return () => { active = false; };
  }, [announce, selected, selectedDecision]);

  const selectedItems = useMemo(() => items.filter((item) => selectedIds.has(item.id)), [items, selectedIds]);

  const toggle = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const toggleAll = () => setSelectedIds((current) =>
    current.size === items.length ? new Set() : new Set(items.map((item) => item.id))
  );

  const closeTriage = () => {
    setSelected(null);
    setSelectedDecision(null);
    setBulkDecision(null);
    setReason("");
    setCanonicalId("");
    setCanonicalItems([]);
    setCanonicalLoading(false);
    setSnoozeUntil("");
  };

  const openTriage = (item: DemandItem, decision: Decision) => {
    closeTriage();
    if (decision === "duplicate") setCanonicalLoading(true);
    setSelected(item);
    setSelectedDecision(decision);
  };

  const openBulkTriage = (decision: Exclude<Decision, "duplicate">) => {
    closeTriage();
    setBulkDecision(decision);
  };

  const openHistory = async (item: DemandItem) => {
    closeTriage();
    setHistoryLoadingId(item.id);
    try {
      const response = await fetch(`/api/v1/demand/${item.id}`, { cache: "no-store" });
      const body = await response.json() as { data?: DemandDetail; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Demand history could not be loaded.");
      setHistoryItem(body.data);
    } catch (error) {
      announce(error instanceof Error ? error.message : "Demand history could not be loaded.");
    } finally {
      setHistoryLoadingId(null);
    }
  };

  const triage = async (item: DemandItem, decision: Decision) => {
    const explanation = reason.trim();
    if (!explanation) { announce("Add a reason before recording a triage decision."); return; }
    if (decision === "duplicate" && !canonicalId) { announce("Select the canonical demand item."); return; }
    if (decision === "snoozed" && !snoozeUntil) { announce("Select when this demand should return."); return; }
    setBusy(item.id);
    try {
      const response = await fetch(`/api/v1/demand/${item.id}`, {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          decision,
          reason: explanation,
          canonicalId: decision === "duplicate" ? canonicalId : undefined,
          snoozeUntil: decision === "snoozed" ? new Date(snoozeUntil).toISOString() : undefined,
        }),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Demand triage failed.");
      setItems((current) => current.filter((candidate) => candidate.id !== item.id));
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
      closeTriage();
      announce(`Demand ${decision}.`);
    } catch (error) {
      announce(error instanceof Error ? error.message : "Demand triage failed.");
    } finally {
      setBusy(null);
    }
  };

  const bulkTriage = async () => {
    const explanation = reason.trim();
    if (!bulkDecision || !explanation || !selectedItems.length) return;
    if (bulkDecision === "snoozed" && !snoozeUntil) {
      announce("Select when the demand should return.");
      return;
    }
    setBusy("bulk");
    try {
      const response = await fetch("/api/v1/demand/bulk-triage", {
        method: "POST",
        headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
        body: JSON.stringify({
          demandIds: selectedItems.map((item) => item.id),
          decision: bulkDecision,
          reason: explanation,
          snoozeUntil: bulkDecision === "snoozed" ? new Date(snoozeUntil).toISOString() : undefined,
        }),
      });
      const body = await response.json() as { data?: { count: number }; error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "Bulk triage failed.");
      const ids = new Set(selectedItems.map((item) => item.id));
      setItems((current) => current.filter((item) => !ids.has(item.id)));
      setSelectedIds(new Set());
      closeTriage();
      announce(`${body.data?.count ?? ids.size} demand items ${bulkDecision}.`);
    } catch (error) {
      announce(error instanceof Error ? error.message : "Bulk triage failed.");
    } finally {
      setBusy(null);
    }
  };

  const requiresSnooze = selectedDecision === "snoozed" || bulkDecision === "snoozed";
  const singleDecisionReady = Boolean(
    reason.trim()
    && selectedDecision
    && (!requiresSnooze || snoozeUntil)
    && (selectedDecision !== "duplicate" || canonicalId)
  );
  const bulkDecisionReady = Boolean(reason.trim() && bulkDecision && (!requiresSnooze || snoozeUntil));

  return (
    <div className="page page-wide">
      <PageHeader title="Demand inbox" description="Review incoming work before it enters replenishment and consumes team capacity.">
        <div className="segmented">
          {statuses.map((candidate) => (
            <button className={status === candidate ? "active" : ""} onClick={() => setStatus(candidate)} key={candidate}>
              {candidate[0].toUpperCase() + candidate.slice(1)}
            </button>
          ))}
        </div>
      </PageHeader>
      <section className="panel">
        <div className="panel-header">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <input type="checkbox" aria-label="Select all demand" checked={items.length > 0 && selectedItems.length === items.length} onChange={toggleAll} />
            <h2>{status[0].toUpperCase() + status.slice(1)} demand</h2>
          </div>
          <span>{items.length} items · governed triage</span>
        </div>
        {selectedItems.length > 0 && (
          <div className="toolbar" role="toolbar" aria-label="Bulk demand actions">
            <strong>{selectedItems.length} selected</strong>
            <Button size="sm" onClick={() => openBulkTriage("accepted")} disabled={busy !== null}>Accept</Button>
            <Button variant="secondary" size="sm" onClick={() => openBulkTriage("deferred")} disabled={busy !== null}>Defer</Button>
            <Button variant="ghost" size="sm" onClick={() => openBulkTriage("snoozed")} disabled={busy !== null}>Snooze</Button>
            <Button variant="ghost" size="sm" onClick={() => openBulkTriage("declined")} disabled={busy !== null}>Decline</Button>
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>Clear</Button>
          </div>
        )}
        {items.length ? (
          <div className="demand-list">
            {items.map((item) => (
              <article className="demand-row" key={item.id}>
                <input type="checkbox" aria-label={`Select ${item.title}`} checked={selectedIds.has(item.id)} onChange={() => toggle(item.id)} />
                <div className="demand-rank">#{item.rank}</div>
                <div className="demand-copy">
                  <strong>{item.title}</strong>
                  <span>{item.description || "No description provided."}</span>
                  <small>
                    {teams.find((team) => team.id === item.teamId)?.name ?? "Workspace"} · {item.classOfService.replace("_", " ")}
                    {item.dueDate ? ` · Due ${formatDate(item.dueDate)}` : ""}
                    {item.snoozeUntil ? ` · Returns ${formatDate(item.snoozeUntil)}` : ""}
                    {item.canonicalDemandId ? ` · Canonical ${item.canonicalDemandId}` : ""}
                  </small>
                  {item.linkedIssue && <a className="issue-id" href={`issues?selected=${item.linkedIssue.id}`}>Replenishment candidate {item.linkedIssue.identifier}</a>}
                </div>
                <div className="demand-signals">
                  <span>Value {item.expectedValue ?? "—"}</span>
                  <span>Risk {item.risk ?? "—"}</span>
                </div>
                <div className="demand-actions">
                  {status === "new" && (
                    <>
                    <Button size="sm" disabled={busy === item.id} onClick={() => openTriage(item, "accepted")}>Accept</Button>
                    <Button variant="secondary" size="sm" disabled={busy === item.id} onClick={() => openTriage(item, "deferred")}>Defer</Button>
                    <Button variant="ghost" size="sm" disabled={busy === item.id} onClick={() => openTriage(item, "snoozed")}>Snooze</Button>
                    <Button variant="ghost" size="sm" disabled={busy === item.id} onClick={() => openTriage(item, "duplicate")}>Duplicate</Button>
                    <Button variant="ghost" size="sm" disabled={busy === item.id} onClick={() => openTriage(item, "declined")}>Decline</Button>
                    </>
                  )}
                  <Button variant="ghost" size="sm" disabled={historyLoadingId === item.id} onClick={() => void openHistory(item)}>{historyLoadingId === item.id ? "Loading…" : "History"}</Button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-settings">
            <Inbox size={24} />
            <strong>No {status} demand</strong>
            <p>Incoming requests become replenishment candidates only after an explicit triage decision.</p>
          </div>
        )}
      </section>
      {(selected || bulkDecision) && (
        <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && closeTriage()}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="demand-triage-title">
            <header className="modal-header">
              <Inbox size={17} />
              <h2 id="demand-triage-title">{bulkDecision ? `Triage ${selectedItems.length} demand items` : `${selectedDecision ?? "Triage"} demand`}</h2>
              <button type="button" className="icon-button" onClick={closeTriage} aria-label="Close"><X size={16} /></button>
            </header>
            <div className="modal-body">
              {selected ? <strong>{selected.title}</strong> : <strong>{selectedItems.length} selected items</strong>}
              <p>Record the decision rationale in the audit trail.</p>
              {requiresSnooze && (
                <label>
                  Return at
                  <input className="field" type="datetime-local" value={snoozeUntil} min={dateTimeLocalValue(new Date())} onChange={(event) => setSnoozeUntil(event.target.value)} />
                </label>
              )}
              {selectedDecision === "duplicate" && (
                <label>
                  Canonical demand
                  <select className="field" value={canonicalId} onChange={(event) => setCanonicalId(event.target.value)} disabled={canonicalLoading}>
                    <option value="">{canonicalLoading ? "Loading accepted demand…" : "Select canonical item"}</option>
                    {canonicalItems.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
                  </select>
                  {!canonicalLoading && canonicalItems.length === 0 && <small>No accepted demand is available in this scope.</small>}
                </label>
              )}
              <textarea className="field" rows={4} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Explain the customer or delivery reasoning…" autoFocus />
            </div>
            <footer className="modal-footer">
              <Button variant="ghost" onClick={closeTriage}>Cancel</Button>
              {selected && selectedDecision
                ? <Button onClick={() => void triage(selected, selectedDecision)} disabled={!singleDecisionReady || busy !== null}>Apply {selectedDecision}</Button>
                : <Button onClick={() => void bulkTriage()} disabled={!bulkDecisionReady || busy !== null}>Apply to {selectedItems.length}</Button>}
            </footer>
          </section>
        </div>
      )}
      {historyItem && (
        <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setHistoryItem(null)}>
          <section className="modal" role="dialog" aria-modal="true" aria-labelledby="demand-history-title">
            <header className="modal-header">
              <Inbox size={17} />
              <h2 id="demand-history-title">Demand history</h2>
              <button type="button" className="icon-button" onClick={() => setHistoryItem(null)} aria-label="Close"><X size={16} /></button>
            </header>
            <div className="modal-body">
              <strong>{historyItem.title}</strong>
              {historyItem.linkedIssue && <a className="issue-id" href={`issues?selected=${historyItem.linkedIssue.id}`}>Open {historyItem.linkedIssue.identifier}</a>}
              {historyItem.source ? (
                <p>
                  Source: {historyItem.source.sourceUrl
                    ? <a href={historyItem.source.sourceUrl} target="_blank" rel="noreferrer">{historyItem.source.provider}</a>
                    : historyItem.source.provider}
                  {historyItem.source.externalId ? ` · ${historyItem.source.externalId}` : ""} · captured {formatDate(historyItem.source.capturedAt)}
                </p>
              ) : <p>Source: manual entry</p>}
              <div className="activity-list" aria-label="Triage decision history">
                {historyItem.decisions.length ? historyItem.decisions.map((decision) => (
                  <div className="activity-row" key={decision.id}>
                    <span className="activity-dot" />
                    <span>
                      <strong>{decision.decision}</strong> by {decision.actor?.displayName || decision.actor?.email || "Workspace member"} · {decision.reason}
                      <small style={{ display: "block", color: "var(--muted)" }}>
                        {formatDate(decision.decidedAt)}
                        {decision.targetIssueId ? ` · issue ${decision.targetIssueId}` : ""}
                        {decision.canonicalId ? ` · canonical ${decision.canonicalId}` : ""}
                        {decision.snoozeUntil ? ` · returns ${formatDate(decision.snoozeUntil)}` : ""}
                      </small>
                    </span>
                  </div>
                )) : <p>No triage decision has been recorded.</p>}
              </div>
            </div>
            <footer className="modal-footer"><Button variant="secondary" onClick={() => setHistoryItem(null)}>Close</Button></footer>
          </section>
        </div>
      )}
    </div>
  );
}

function PageHeader({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className="page-header">
      <div className="page-heading">
        <div className="eyebrow">Product operating loop</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {children && <div className="header-actions">{children}</div>}
    </div>
  );
}
