import { createHash } from "node:crypto";

export type ThemeEvidence = {
  id: string;
  kind: string;
  quote: string;
  sourceSystem: string;
  sourceExternalId?: string | null;
  customerId?: string | null;
  updatedAt: Date | string;
};

export type ThemeCandidate = {
  themeKey: string;
  title: string;
  description: string;
  evidenceIds: string[];
  confidence: number;
};

const stopWords = new Set([
  "about", "after", "again", "also", "because", "been", "being", "could", "customer", "from", "have", "into",
  "more", "need", "please", "should", "that", "their", "there", "these", "they", "this", "want", "with", "would",
]);

function tokens(value: string) {
  return value.toLowerCase().match(/[a-z0-9]{4,}/g)?.filter((token) => !stopWords.has(token)) ?? [];
}

function title(value: string) {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (character) => character.toUpperCase());
}

export function customerEvidenceDatasetVersion(evidence: ThemeEvidence[]) {
  return createHash("sha256").update(JSON.stringify(
    evidence
      .slice()
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        quote: item.quote,
        sourceSystem: item.sourceSystem,
        sourceExternalId: item.sourceExternalId ?? null,
        customerId: item.customerId ?? null,
        updatedAt: new Date(item.updatedAt).toISOString(),
      })),
  )).digest("hex");
}

export function clusterCustomerEvidence(evidence: ThemeEvidence[]): ThemeCandidate[] {
  const tokenFrequency = new Map<string, number>();
  for (const item of evidence) {
    for (const token of new Set(tokens(`${item.kind} ${item.quote}`))) {
      tokenFrequency.set(token, (tokenFrequency.get(token) ?? 0) + 1);
    }
  }
  const groups = new Map<string, ThemeEvidence[]>();
  for (const item of evidence.slice().sort((left, right) => left.id.localeCompare(right.id))) {
    const strongest = [...new Set(tokens(`${item.kind} ${item.quote}`))]
      .sort((left, right) => (tokenFrequency.get(right) ?? 0) - (tokenFrequency.get(left) ?? 0) || left.localeCompare(right))
      .find((token) => (tokenFrequency.get(token) ?? 0) > 1);
    const themeKey = strongest ?? `kind:${item.kind.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    groups.set(themeKey, [...(groups.get(themeKey) ?? []), item]);
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([themeKey, items]) => ({
      themeKey,
      title: title(themeKey.replace(/^kind:/, "")),
      description: `${items.length} retained evidence record${items.length === 1 ? "" : "s"} share this reviewable product signal.`,
      evidenceIds: items.map(({ id }) => id),
      confidence: Math.min(95, 55 + items.length * 10),
    }));
}
