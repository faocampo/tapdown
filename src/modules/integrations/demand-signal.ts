const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type IntegrationDemandSignal = {
  externalId: string;
  title: string;
  description: string;
  sourceUrl: string;
  evidence: Record<string, string>;
};

function boundedText(value: unknown, maximum: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, maximum) : "";
}

function boundedHttpUrl(value: unknown) {
  const candidate = boundedText(value, 2_000);
  if (!candidate) return "";
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function extractSlackDemandTitle(text: string) {
  const match = text.match(/^\s*(?:curve\s+)?demand\s*:\s*(.+?)\s*$/i);
  return match ? boundedText(match[1], 240) || undefined : undefined;
}

export function demandSignalFromNormalized(provider: string, normalized: Record<string, unknown>, providerEventId: string): IntegrationDemandSignal | null {
  if (provider === "slack") {
    const title = boundedText(normalized.demandTitle, 240);
    const channelId = boundedText(normalized.channelId, 100);
    const threadId = boundedText(normalized.threadId, 100) || boundedText(normalized.eventId, 100) || boundedText(providerEventId, 100);
    if (!title || !channelId || !threadId) return null;
    return {
      externalId: `thread:${channelId}:${threadId}`,
      title,
      description: `Captured from an explicit Slack demand command in channel ${channelId}.`,
      sourceUrl: `slack://${channelId}/${threadId}`,
      evidence: { eventType: boundedText(normalized.eventType, 80), channelId, threadId },
    };
  }
  if (provider === "gitlab") {
    const event = boundedText(normalized.event, 80);
    const action = boundedText(normalized.issueAction, 80);
    const projectId = boundedText(normalized.projectId, 100);
    const issueId = boundedText(normalized.issueId, 100);
    const title = boundedText(normalized.demandTitle, 240);
    const sourceUrl = boundedHttpUrl(normalized.issueUrl);
    if (event !== "issue" || !["open", "reopen"].includes(action) || !projectId || !issueId || !title || !sourceUrl) return null;
    return {
      externalId: `issue:${projectId}:${issueId}`,
      title,
      description: `Captured from GitLab issue #${issueId}.`,
      sourceUrl,
      evidence: { event, action, projectId, issueId },
    };
  }
  return null;
}

export function resolveDemandTeamId(config: unknown, provider: string, normalized: Record<string, unknown>) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return undefined;
  const values = config as Record<string, unknown>;
  const mappingKey = provider === "slack" ? "demandTeamByChannel" : provider === "gitlab" ? "demandTeamByProject" : "";
  const sourceKey = provider === "slack" ? boundedText(normalized.channelId, 100) : boundedText(normalized.projectId, 100);
  const mapping = mappingKey && values[mappingKey] && typeof values[mappingKey] === "object" && !Array.isArray(values[mappingKey])
    ? values[mappingKey] as Record<string, unknown>
    : {};
  const mapped = sourceKey ? mapping[sourceKey] : undefined;
  if (typeof mapped === "string" && UUID.test(mapped)) return mapped;
  return typeof values.demandTeamId === "string" && UUID.test(values.demandTeamId) ? values.demandTeamId : undefined;
}
