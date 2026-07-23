import { describe, expect, it } from "vitest";
import { customerEvidencePrivacy } from "./customer-privacy";

const retained = {
  reviewStatus: "accepted",
  evidenceRetentionUntil: "2030-01-01T00:00:00.000Z",
  customerRetentionUntil: "2030-01-01T00:00:00.000Z",
} as const;
const now = new Date("2026-07-23T00:00:00.000Z");

describe("customer evidence privacy", () => {
  it("shows accepted customer-approved evidence contextually and in exports", () => {
    const input = { ...retained, sensitivity: "customer_approved" as const };
    expect(customerEvidencePrivacy(input, "contextual", { now })).toMatchObject({ visible: true, retained: true, redacted: false });
    expect(customerEvidencePrivacy(input, "export", { now })).toMatchObject({ visible: true, retained: true, redacted: false });
  });

  it("keeps restricted evidence in the ledger but excludes it from every broad consumer", () => {
    const input = { ...retained, sensitivity: "restricted" as const };
    expect(customerEvidencePrivacy(input, "ledger", { now })).toMatchObject({ visible: true, retained: true });
    for (const context of ["aggregation", "contextual", "export"] as const) {
      expect(customerEvidencePrivacy(input, context, { now })).toMatchObject({ visible: false, redacted: true, reason: "restricted" });
    }
  });

  it("requires an explicit manager filter for internal context and always excludes it from CSV", () => {
    const input = { ...retained, sensitivity: "internal" as const };
    expect(customerEvidencePrivacy(input, "contextual", { now })).toMatchObject({ visible: false, reason: "not_approved_for_context" });
    expect(customerEvidencePrivacy(input, "contextual", { now, includeInternal: true })).toMatchObject({ visible: true });
    expect(customerEvidencePrivacy(input, "export", { now, includeInternal: true })).toMatchObject({ visible: false });
  });

  it("excludes expired evidence while preserving a legal hold", () => {
    const expired = {
      ...retained,
      sensitivity: "customer_approved" as const,
      evidenceRetentionUntil: "2026-07-22T23:59:59.000Z",
    };
    expect(customerEvidencePrivacy(expired, "ledger", { now })).toMatchObject({ visible: false, retained: false, reason: "retention_expired" });
    expect(customerEvidencePrivacy(expired, "contextual", { now })).toMatchObject({ visible: false, retained: false, reason: "retention_expired" });
    expect(customerEvidencePrivacy({ ...expired, retentionClass: "legal_hold" }, "contextual", { now })).toMatchObject({ visible: true, retained: true });
  });

  it("keeps proposed evidence out of contextual reads and exports", () => {
    const input = { ...retained, sensitivity: "customer_approved" as const, reviewStatus: "proposed" };
    expect(customerEvidencePrivacy(input, "contextual", { now })).toMatchObject({ visible: false, reason: "not_accepted" });
    expect(customerEvidencePrivacy(input, "export", { now })).toMatchObject({ visible: false, reason: "not_accepted" });
  });
});
