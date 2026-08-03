"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Check, ExternalLink } from "lucide-react";
import { formatDate } from "@/lib/utils";

type Notification = { id: string; type: string; title: string; body: string; actionUrl?: string | null; readAt?: string | null; createdAt: string };

export function NotificationsPopover() {
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const response = await fetch("/api/v1/kanban/notifications", { cache: "no-store" });
      if (!response.ok) return;
      const body = await response.json() as { data?: Notification[] };
      if (active) { setItems(body.data ?? []); setLoaded(true); }
    };
    void load().catch(() => { if (active) setLoaded(true); });
    const timer = window.setInterval(() => { void load().catch(() => undefined); }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const unread = items.filter((item) => !item.readAt).length;
  const markLocal = (id: string) => { setItems((current) => current.map((item) => item.id === id ? { ...item, readAt: new Date().toISOString() } : item)); void fetch(`/api/v1/kanban/notifications/${id}`, { method: "POST", headers: { "idempotency-key": crypto.randomUUID() } }).catch(() => undefined); };

  return <div style={{ position: "relative" }}><button type="button" className="icon-button" aria-label={unread ? `${unread} unread notifications` : "Notifications"} aria-expanded={open} onClick={() => setOpen((current) => !current)}><Bell size={16} />{unread > 0 && <span aria-hidden="true" style={{ position: "absolute", top: 0, right: 0, minWidth: 15, height: 15, borderRadius: 9, padding: "0 3px", background: "#b42318", color: "white", fontSize: 9, lineHeight: "15px", textAlign: "center" }}>{unread > 99 ? "99+" : unread}</span>}</button>{open && <section className="panel" role="dialog" aria-label="Notifications" style={{ position: "absolute", zIndex: 40, top: 38, right: 0, width: "min(380px, calc(100vw - 30px))", padding: 0, boxShadow: "0 18px 50px rgba(20,20,25,.16)" }}><div className="panel-header" style={{ padding: "12px 14px" }}><div><h2>Notifications</h2><small style={{ color: "var(--muted)" }}>{loaded ? `${unread} unread` : "Loading signals…"}</small></div><button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="Close notifications"><Check size={14} /></button></div>{items.length ? <div style={{ maxHeight: 420, overflow: "auto" }}>{items.slice(0, 50).map((item) => <article key={item.id} style={{ padding: "11px 14px", borderTop: "1px solid var(--border)", background: item.readAt ? "var(--surface)" : "var(--surface-muted)" }}><div style={{ display: "flex", gap: 8, alignItems: "start" }}><span className={`activity-dot ${item.readAt ? "resolved" : "blocked"}`} /><div style={{ minWidth: 0, flex: 1 }}><strong style={{ display: "block", fontSize: 12 }}>{item.title}</strong><p style={{ margin: "4px 0", fontSize: 11, color: "var(--muted)", lineHeight: 1.45 }}>{item.body}</p><small style={{ color: "var(--faint)" }}>{item.type.replaceAll("_", " ")} · {formatDate(item.createdAt)}</small>{item.actionUrl && <Link href={item.actionUrl} onClick={() => markLocal(item.id)} style={{ display: "inline-flex", alignItems: "center", gap: 4, marginTop: 6, fontSize: 11 }}>Open affected work <ExternalLink size={11} /></Link>}</div>{!item.readAt && <button type="button" className="icon-button" onClick={() => markLocal(item.id)} aria-label={`Mark ${item.title} as read`}><Check size={13} /></button>}</div></article>)}</div> : <div className="empty-settings" style={{ padding: 28 }}><Bell size={22} /><strong>No flow signals</strong><p>SLE warnings, WIP violations, Fixed-Date risk, bottleneck, blocker escalations, and stale-work signals will appear here.</p></div>}</section>}</div>;
}
