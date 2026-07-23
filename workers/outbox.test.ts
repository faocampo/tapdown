import { describe, expect, it } from "vitest";
import { correlationContextForEvent } from "./outbox";

describe("outbox correlation context", () => {
  it("propagates bounded transition correlation fields while retaining authoritative event identity", () => {
    expect(correlationContextForEvent({ id: "event-1", workspace_id: "workspace-authoritative", event_type: "kanban.issue.transitioned", aggregate_id: "issue-authoritative", attempts: 1, payload: { correlationId: "request-1", requestId: "request-1", actorId: "user-1", teamId: "team-1", workflowId: "workflow-1", workspaceId: "spoofed" } })).toEqual({ correlationId: "request-1", requestId: "request-1", actorId: "user-1", teamId: "team-1", workflowId: "workflow-1", outboxEventId: "event-1", aggregateId: "issue-authoritative", workspaceId: "workspace-authoritative" });
  });

  it("drops unbounded or malformed payload fields", () => {
    const invalid = "x".repeat(129);
    expect(correlationContextForEvent({ id: "event-1", workspace_id: "workspace", event_type: "kanban.issue.transitioned", aggregate_id: "issue", attempts: 1, payload: { correlationId: invalid, requestId: "bad value" } })).toMatchObject({ correlationId: undefined, requestId: undefined, workspaceId: "workspace", aggregateId: "issue" });
  });
});
