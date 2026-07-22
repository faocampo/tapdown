import { describe, expect, it } from "vitest";
import { renderReportHtml } from "./render";

describe("report rendering", () => {
  it("escapes narrative content and returns a reproducible checksum", () => {
    const input = { title: "Weekly report", audience: "team", datasetVersion: "v1", narrative: { sections: [{ heading: "Health", body: "<script>alert(1)</script>", citations: ["source-1"], metrics: { wip: 3 } }], sources: [{ id: "source-1", sourceType: "metric", sourceId: "m1", label: "WIP" }] } };
    const first = renderReportHtml(input);
    const second = renderReportHtml(input);
    expect(first.html).not.toContain("<script>alert");
    expect(first.checksum).toBe(second.checksum);
    expect(first.html).toContain("source-1");
  });
});
