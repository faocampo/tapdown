import Link from "next/link";
import { hasSupabaseConfiguration } from "@/lib/auth/server";
import { LoginForm } from "./login-form";

export default function LoginPage() {
  const configured = hasSupabaseConfiguration();
  return <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 24, background: "#f6f6f8" }}><section style={{ width: "min(420px, 100%)", background: "white", border: "1px solid #e3e3e8", borderRadius: 16, padding: 32, boxShadow: "0 18px 60px rgba(20,20,25,.08)" }}><div className="brand-mark" style={{ color: "white", marginBottom: 24 }}>C</div><div className="eyebrow">Product delivery, connected</div><h1 style={{ fontSize: 26, letterSpacing: "-.03em", margin: "0 0 9px" }}>Sign in to Curve</h1><p style={{ color: "var(--muted)", lineHeight: 1.6, margin: "0 0 24px" }}>Use the administrator account created for this workspace.</p>{configured ? <LoginForm /> : <><div style={{ borderRadius: 9, background: "#f1f1f5", padding: 12, color: "var(--muted)", fontSize: 12, lineHeight: 1.5 }}>Authentication activates when the Supabase environment values are configured. Product review is available in demo mode.</div><Link href="/w/curve/my-work" style={{ display: "block", textAlign: "center", marginTop: 16, color: "var(--accent)", fontWeight: 600 }}>Open demo workspace</Link></>}</section></main>;
}
