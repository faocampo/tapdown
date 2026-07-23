import { describe, expect, it } from "vitest";
import { sanitizeWorkerDiagnostic } from "./diagnostics";

describe("worker diagnostics", () => {
  it("redacts credentials, authorization values, and provider token formats", () => {
    const diagnostic = sanitizeWorkerDiagnostic(
      "postgresql://worker:super-secret@db.example/curve password=hunter2 Authorization: Bearer abc.def.ghi token=xoxb-12345678-abcdef sk-abcdefghijklmnopqrstuvwxyz",
    );
    expect(diagnostic).toContain("postgresql://[redacted]@db.example/curve");
    expect(diagnostic).toContain("password=[redacted]");
    expect(diagnostic).toContain("Authorization: [redacted]");
    expect(diagnostic).not.toContain("super-secret");
    expect(diagnostic).not.toContain("hunter2");
    expect(diagnostic).not.toContain("abc.def.ghi");
    expect(diagnostic).not.toContain("xoxb-");
    expect(diagnostic).not.toContain("sk-");
  });

  it("bounds persisted diagnostics", () => {
    expect(sanitizeWorkerDiagnostic("x".repeat(10_000))).toHaveLength(4_000);
    expect(sanitizeWorkerDiagnostic(new Error("brief"), 3)).toBe("bri");
  });
});
