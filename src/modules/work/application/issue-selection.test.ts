import { describe, expect, it } from "vitest";
import { parseIssueSelection, withIssueSelection } from "./issue-selection";

describe("issue selection URL state", () => {
  it("parses valid unique IDs in a deterministic order", () => {
    expect(parseIssueSelection("issue-2,issue_1,issue-2,not valid,")).toEqual(["issue-2", "issue_1"]);
    expect(parseIssueSelection(null)).toEqual([]);
  });

  it("updates only the selection parameter and preserves unrelated state", () => {
    const params = new URLSearchParams("filter=active&selected=issue-9&q=search");
    expect(withIssueSelection(params, ["issue-3", "issue-1", "issue-3"]).toString()).toBe("filter=active&selected=issue-9&q=search&selection=issue-1%2Cissue-3");
    expect(withIssueSelection(params, []).toString()).toBe("filter=active&selected=issue-9&q=search");
  });
});
