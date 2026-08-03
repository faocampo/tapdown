import { describe, expect, it } from "vitest";
import { demandSignalFromNormalized, extractSlackDemandTitle, resolveDemandTeamId } from "./demand-signal";

describe("integration demand signals", () => {
  it("extracts only explicit bounded Slack demand commands", () => {
    expect(extractSlackDemandTitle("Ordinary product conversation")).toBeUndefined();
    expect(extractSlackDemandTitle("Curve demand: Improve mobile onboarding")).toBe("Improve mobile onboarding");
    expect(extractSlackDemandTitle(`demand: ${"x".repeat(300)}`)).toHaveLength(240);
  });

  it("creates safe Slack source evidence without retaining message text", () => {
    const signal = demandSignalFromNormalized("slack", { eventId: "E1", eventType: "message", channelId: "C1", threadId: "T1", demandTitle: "Improve onboarding" }, "E1");
    expect(signal).toEqual(expect.objectContaining({ externalId: "thread:C1:T1", title: "Improve onboarding", sourceUrl: "slack://C1/T1" }));
    expect(JSON.stringify(signal)).not.toContain("demandTitle");
    expect(demandSignalFromNormalized("slack", { channelId: "C1", threadId: "T1" }, "E1")).toBeNull();
  });

  it("accepts opened GitLab issues and ignores merge requests", () => {
    expect(demandSignalFromNormalized("gitlab", { event: "issue", issueAction: "open", projectId: "12", issueId: "4", demandTitle: "Customer export", issueUrl: "https://gitlab.example/issues/4" }, "G1")).toEqual(expect.objectContaining({ externalId: "issue:12:4", title: "Customer export" }));
    expect(demandSignalFromNormalized("gitlab", { event: "issue", issueAction: "reopen", projectId: "12", issueId: "4", demandTitle: "Customer export", issueUrl: "https://gitlab.example/issues/4" }, "G2")).toEqual(expect.objectContaining({ externalId: "issue:12:4", title: "Customer export" }));
    expect(demandSignalFromNormalized("gitlab", { event: "merge_request", projectId: "12", issueId: "4", demandTitle: "MR" }, "G1")).toBeNull();
    expect(demandSignalFromNormalized("gitlab", { event: "issue", issueAction: "open", projectId: "12", issueId: "4", demandTitle: "Unsafe URL", issueUrl: "javascript:alert(1)" }, "G1")).toBeNull();
  });

  it("prefers provider mapping and validates configured team identifiers", () => {
    const fallback = "11111111-1111-4111-8111-111111111111";
    const mapped = "22222222-2222-4222-8222-222222222222";
    expect(resolveDemandTeamId({ demandTeamId: fallback, demandTeamByChannel: { C1: mapped } }, "slack", { channelId: "C1" })).toBe(mapped);
    expect(resolveDemandTeamId({ demandTeamId: fallback }, "gitlab", { projectId: "12" })).toBe(fallback);
    expect(resolveDemandTeamId({ demandTeamId: "invalid" }, "gitlab", { projectId: "12" })).toBeUndefined();
  });
});
