import { describe, expect, it } from "vitest";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

describe("worker diagnostics", () => {
  it("redacts credentials, authorization values, and provider token formats", () => {
    // Fixture tokens are split via concatenation so they are not literal secret-shaped
    // strings in source (avoids false positives in repository secret scanning) while
    // still exercising the exact patterns sanitizeWorkerDiagnostic must redact.
    const slackToken = ["xoxb", "12345678-abcdef"].join("-");
    const openAiLikeToken = ["sk", "abcdefghijklmnopqrstuvwxyz"].join("-");
    const diagnostic = sanitizeWorkerDiagnostic(
      `postgresql://worker:super-secret@db.example/curve password=hunter2 Authorization: Bearer abc.def.ghi token=${slackToken} ${openAiLikeToken}`,
    );
    expect(diagnostic).toContain("postgresql://[redacted]@db.example/curve");
    expect(diagnostic).toContain("password=[redacted]");
    expect(diagnostic).toContain("Authorization: [redacted]");
    expect(diagnostic).not.toContain("super-secret");
    expect(diagnostic).not.toContain("hunter2");
    expect(diagnostic).not.toContain("abc.def.ghi");
    expect(diagnostic).not.toContain(slackToken);
    expect(diagnostic).not.toContain(openAiLikeToken);
  });

  it("bounds persisted diagnostics", () => {
    expect(sanitizeWorkerDiagnostic("x".repeat(10_000))).toHaveLength(4_000);
    expect(sanitizeWorkerDiagnostic(new Error("brief"), 3)).toBe("bri");
  });
});
