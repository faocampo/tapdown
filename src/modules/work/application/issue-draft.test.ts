import { describe, expect, it } from "vitest";
import { issueDraftKey, parseIssueDraft } from "./issue-draft";

describe("issue drafts", () => {
  it("accepts a bounded draft and rejects invalid stored data", () => {
    expect(parseIssueDraft('{"title":"Draft","description":"Context","teamId":"team-1","priority":"high"}')).toMatchObject({ title: "Draft", priority: "high" });
    expect(parseIssueDraft('{"title":42}')).toBeNull();
    expect(issueDraftKey("workspace-1")).toBe("curve:issue-draft:workspace-1");
  });
});
