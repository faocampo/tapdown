"use client";

import { useState } from "react";
import { Check, Send } from "lucide-react";
import { Button } from "@/components/ui/button";

type ProjectUpdate = { id: string; health: string; changeSummary: string; confidence: number; createdAt: string; followUpAt?: string | null; sourceSnapshot: { datasetVersion: string }; healthTransition?: { from: string; to: string } };

export function ProjectUpdateComposer({ projectId, initialHealth, announce, onCreated }: { projectId: string; initialHealth: "on_track" | "at_risk" | "off_track"; announce: (message: string) => void; onCreated: (update: ProjectUpdate) => void }) {
  const [health, setHealth] = useState<"on_track" | "at_risk" | "off_track">(initialHealth);
  const [confidence, setConfidence] = useState(80);
  const [changeSummary, setChangeSummary] = useState("");
  const [decisionsNeeded, setDecisionsNeeded] = useState("");
  const [followUpAt, setFollowUpAt] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!changeSummary.trim()) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/v1/projects/${projectId}/updates`, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() }, body: JSON.stringify({ health, confidence, changeSummary: changeSummary.trim(), decisionsNeeded: decisionsNeeded.split("\n").map((value) => value.trim()).filter(Boolean), followUpAt: followUpAt ? new Date(`${followUpAt}T12:00:00.000Z`).toISOString() : undefined }) });
      const body = await response.json() as { data?: ProjectUpdate; error?: { message?: string } };
      if (!response.ok || !body.data) throw new Error(body.error?.message ?? "Project update could not be recorded.");
      onCreated(body.data); setChangeSummary(""); setDecisionsNeeded(""); setFollowUpAt(""); announce("Project update recorded with a frozen source snapshot.");
    } catch (error) { announce(error instanceof Error ? error.message : "Project update could not be recorded."); } finally { setBusy(false); }
  };

  return <form className="panel" onSubmit={(event) => void submit(event)} aria-labelledby="project-update-title"><div className="panel-header"><div><h2 id="project-update-title">Publish project update</h2><p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: 12 }}>Capture the current delivery signal and the evidence used for it.</p></div><Send size={16} aria-hidden="true" /></div><div className="form-row"><label>Health<select className="field" value={health} onChange={(event) => setHealth(event.target.value as typeof health)}><option value="on_track">On track</option><option value="at_risk">At risk</option><option value="off_track">Off track</option></select></label><label>Confidence<input className="field" type="number" min={0} max={100} value={confidence} onChange={(event) => setConfidence(Number(event.target.value))} /><small className="property-hint">0–100%</small></label><label>Follow-up date<input className="field" type="date" value={followUpAt} onChange={(event) => setFollowUpAt(event.target.value)} /></label></div><label>Change summary<textarea className="field" rows={3} value={changeSummary} onChange={(event) => setChangeSummary(event.target.value)} placeholder="What changed in scope, flow, risk, or delivery confidence?" required /></label><label style={{ marginTop: 10 }}>Decisions needed<textarea className="field" rows={2} value={decisionsNeeded} onChange={(event) => setDecisionsNeeded(event.target.value)} placeholder="One decision or owner request per line" /></label><div className="modal-footer" style={{ padding: "12px 0 0" }}><span className="property-hint"><Check size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Curve freezes the canonical project evidence on publish.</span><Button type="submit" disabled={busy || !changeSummary.trim()}>{busy ? "Publishing…" : "Publish update"}</Button></div></form>;
}
