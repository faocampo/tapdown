import { describe, expect, it } from "vitest";
import { clusterCustomerEvidence, customerEvidenceDatasetVersion, type ThemeEvidence } from "./customer-themes";

const evidence: ThemeEvidence[] = [
  { id: "evidence-b", kind: "navigation", quote: "Navigation changes need a clearer preview.", sourceSystem: "interview", sourceExternalId: "2", customerId: "customer-1", updatedAt: "2026-07-23T00:00:00.000Z" },
  { id: "evidence-a", kind: "adoption", quote: "A navigation preview would reduce adoption risk.", sourceSystem: "interview", sourceExternalId: "1", customerId: "customer-1", updatedAt: "2026-07-22T00:00:00.000Z" },
  { id: "evidence-c", kind: "reporting", quote: "Export a concise report for leadership.", sourceSystem: "support", sourceExternalId: "3", customerId: "customer-2", updatedAt: "2026-07-21T00:00:00.000Z" },
];

describe("customer theme aggregation", () => {
  it("produces the same dataset identity and clusters regardless of input order", () => {
    expect(customerEvidenceDatasetVersion(evidence)).toBe(customerEvidenceDatasetVersion([...evidence].reverse()));
    expect(clusterCustomerEvidence(evidence)).toEqual(clusterCustomerEvidence([...evidence].reverse()));
  });

  it("preserves deterministic evidence ordering, confidence, and a stable fallback key", () => {
    const themes = clusterCustomerEvidence(evidence);
    expect(themes.find((theme) => theme.themeKey === "navigation")).toMatchObject({
      evidenceIds: ["evidence-a", "evidence-b"],
      confidence: 75,
    });
    expect(themes.find((theme) => theme.themeKey === "kind:reporting")).toMatchObject({
      title: "Reporting",
      evidenceIds: ["evidence-c"],
      confidence: 65,
    });
  });

  it("changes the dataset version when canonical evidence changes", () => {
    const changed = evidence.map((item) => item.id === "evidence-a" ? { ...item, quote: `${item.quote} Updated.` } : item);
    expect(customerEvidenceDatasetVersion(changed)).not.toBe(customerEvidenceDatasetVersion(evidence));
  });
});
