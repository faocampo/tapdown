import { createHmac, timingSafeEqual } from "node:crypto";

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyGitLabToken(received: string | null, expected: string | undefined) {
  return Boolean(received && expected && safeEqual(received, expected));
}

export function verifySlackSignature(input: { body: string; timestamp: string | null; signature: string | null; secret?: string; now?: number }) {
  if (!input.timestamp || !input.signature || !input.secret) return false;
  const now = input.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(input.timestamp)) > 300) return false;
  const digest = `v0=${createHmac("sha256", input.secret).update(`v0:${input.timestamp}:${input.body}`).digest("hex")}`;
  return safeEqual(input.signature, digest);
}
