import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DemandView } from "./demand-view";

const team = { id: "11111111-1111-4111-8111-111111111111", key: "APP", name: "Applications", color: "#456", workflowId: "workflow-1" };
const incoming = {
  id: "22222222-2222-4222-8222-222222222222",
  title: "Incoming request",
  status: "new",
  teamId: team.id,
  classOfService: "standard",
  createdAt: "2026-07-23T10:00:00.000Z",
  rank: 1,
};
const canonical = {
  ...incoming,
  id: "33333333-3333-4333-8333-333333333333",
  title: "Accepted canonical request",
  status: "accepted",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

describe("DemandView", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("links a duplicate to an authorized accepted demand item", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("status=new")) return json({ data: [incoming] });
      if (url.includes("status=accepted")) return json({ data: [canonical] });
      if (url.endsWith(`/demand/${incoming.id}`) && init?.method === "POST") return json({ data: {} });
      return json({ error: { message: "Unexpected request" } }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<DemandView teams={[team]} announce={vi.fn()} />);

    const row = (await view.findByText(incoming.title)).closest("article");
    expect(row).not.toBeNull();
    fireEvent.click(within(row!).getByRole("button", { name: "Duplicate" }));
    const canonicalSelect = await view.findByLabelText("Canonical demand");
    await waitFor(() => expect(canonicalSelect).not.toBeDisabled());
    fireEvent.change(canonicalSelect, { target: { value: canonical.id } });
    fireEvent.change(view.getByPlaceholderText("Explain the customer or delivery reasoning…"), { target: { value: "Already represented" } });
    fireEvent.click(view.getByRole("button", { name: "Apply duplicate" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/v1/demand/${incoming.id}`,
      expect.objectContaining({ method: "POST" })
    ));
    const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith(`/demand/${incoming.id}`));
    expect(JSON.parse(String(request?.[1]?.body))).toEqual(expect.objectContaining({
      decision: "duplicate",
      canonicalId: canonical.id,
      reason: "Already represented",
    }));
  });

  it("applies one explicit wake time to every selected snoozed item", async () => {
    const second = { ...incoming, id: "44444444-4444-4444-8444-444444444444", title: "Second request", rank: 2 };
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("status=new")) return json({ data: [incoming, second] });
      if (url.endsWith("/bulk-triage") && init?.method === "POST") return json({ data: { count: 2 } });
      return json({ error: { message: "Unexpected request" } }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<DemandView teams={[team]} announce={vi.fn()} />);

    fireEvent.click(await view.findByLabelText("Select all demand"));
    fireEvent.click(within(view.getByRole("toolbar", { name: "Bulk demand actions" })).getByRole("button", { name: "Snooze" }));
    fireEvent.change(view.getByLabelText("Return at"), { target: { value: "2030-07-23T12:30" } });
    fireEvent.change(view.getByPlaceholderText("Explain the customer or delivery reasoning…"), { target: { value: "Wait for next review" } });
    fireEvent.click(view.getByRole("button", { name: "Apply to 2" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/demand/bulk-triage",
      expect.objectContaining({ method: "POST" })
    ));
    const request = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/bulk-triage"));
    expect(JSON.parse(String(request?.[1]?.body))).toEqual(expect.objectContaining({
      demandIds: [incoming.id, second.id],
      decision: "snoozed",
      reason: "Wait for next review",
      snoozeUntil: new Date("2030-07-23T12:30").toISOString(),
    }));
  });

  it("shows the replenishment candidate and auditable source decision history", async () => {
    const accepted = {
      ...incoming,
      status: "accepted",
      issueId: "55555555-5555-4555-8555-555555555555",
      linkedIssue: { id: "55555555-5555-4555-8555-555555555555", identifier: "APP-42", stateId: "queue", committedAt: null },
    };
    const detail = {
      ...accepted,
      source: { provider: "slack", externalId: "thread-42", sourceUrl: "https://slack.example/thread-42", capturedAt: "2026-07-23T10:00:00.000Z" },
      decisions: [{
        id: "66666666-6666-4666-8666-666666666666",
        decision: "accepted",
        reason: "Matches the product objective",
        targetIssueId: accepted.issueId,
        decidedAt: "2026-07-23T11:00:00.000Z",
        actor: { displayName: "Product Lead", email: "lead@example.com" },
      }],
    };
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("status=new")) return json({ data: [] });
      if (url.includes("status=accepted")) return json({ data: [accepted] });
      if (url.endsWith(`/demand/${accepted.id}`)) return json({ data: detail });
      return json({ error: { message: "Unexpected request" } }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<DemandView teams={[team]} announce={vi.fn()} />);

    fireEvent.click(view.getByRole("button", { name: "Accepted" }));
    const issueLink = await view.findByRole("link", { name: "Replenishment candidate APP-42" });
    expect(issueLink).toHaveAttribute("href", `issues?selected=${accepted.issueId}`);
    fireEvent.click(view.getByRole("button", { name: "History" }));

    expect(await view.findByRole("heading", { name: "Demand history" })).toBeInTheDocument();
    expect(view.getByText(/Matches the product objective/)).toBeInTheDocument();
    expect(view.getByRole("link", { name: "slack" })).toHaveAttribute("href", "https://slack.example/thread-42");
  });
});
