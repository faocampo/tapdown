"use client";

import { FormEvent, useState } from "react";

export function LoginForm() {
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(undefined);
    const form = new FormData(event.currentTarget);
    const response = await fetch("/auth/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      }),
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: unknown };
      const message = typeof payload.error === "string" && payload.error !== "{}" ? payload.error : "Supabase Auth is unavailable. Verify the project Auth service configuration and retry.";
      setError(message);
      setLoading(false);
      return;
    }
    window.location.assign("/w/curve/my-work");
  }

  return <form onSubmit={submit} style={{ display: "grid", gap: 12 }}>
    <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 600 }}>
      Email
      <input name="email" type="email" autoComplete="email" required style={{ height: 42, borderRadius: 9, border: "1px solid var(--border-strong)", padding: "0 12px" }} />
    </label>
    <label style={{ display: "grid", gap: 6, fontSize: 13, fontWeight: 600 }}>
      Password
      <input name="password" type="password" autoComplete="current-password" required style={{ height: 42, borderRadius: 9, border: "1px solid var(--border-strong)", padding: "0 12px" }} />
    </label>
    {error ? <p role="alert" style={{ margin: 0, color: "#b42318", fontSize: 13 }}>{error}</p> : null}
    <button type="submit" disabled={loading} style={{ height: 42, borderRadius: 9, border: 0, background: "var(--accent)", color: "white", fontWeight: 700, cursor: loading ? "progress" : "pointer" }}>
      {loading ? "Signing in…" : "Sign in"}
    </button>
  </form>;
}
