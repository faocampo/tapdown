const MAX_DIAGNOSTIC_LENGTH = 4_000;

const secretPatterns: Array<[RegExp, string]> = [
  [/\b([a-z][a-z0-9+.-]*):\/\/([^:/\s]+):([^@\s]+)@/gi, "$1://[redacted]@"],
  [/\b(bearer)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [/\b((?:password|passwd|token|secret|api[_-]?key|authorization)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[redacted]"],
  [/\b(sk-[A-Za-z0-9_-]{12,}|xox[baprs]-[A-Za-z0-9-]{8,})\b/g, "[redacted]"],
];

export function sanitizeWorkerDiagnostic(error: unknown, maximumLength = MAX_DIAGNOSTIC_LENGTH) {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown worker error";
  const redacted = secretPatterns.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), raw);
  return redacted.slice(0, Math.max(1, Math.min(maximumLength, MAX_DIAGNOSTIC_LENGTH)));
}
