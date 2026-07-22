import { describe, expect, it } from "vitest";
import { renderReportHtml, renderReportPdf } from "./render";

const input = {
  title: "Engineering report",
  audience: "engineering_leadership",
  datasetVersion: "metrics-v1",
  narrative: {
    sections: [{ heading: "Flow", body: "Throughput remained stable.", citations: ["flow-metrics"], metrics: { throughput: 5 } }],
    sources: [{ sourceType: "metric", sourceId: "flow-metrics", sourceUrl: "https://curve.example.test/metrics", label: "Flow metrics" }],
  },
};

describe("report rendering", () => {
  it("renders deterministic HTML and PDF checksums from the same frozen narrative", () => {
    const html = renderReportHtml(input);
    const pdf = renderReportPdf(input);
    expect(html.checksum).toHaveLength(64);
    expect(pdf.checksum).toHaveLength(64);
    expect(pdf.data.subarray(0, 8).toString("ascii")).toBe("%PDF-1.4");
    expect(renderReportPdf(input).checksum).toBe(pdf.checksum);
  });

  it("escapes HTML narrative content", () => {
    const rendered = renderReportHtml({ ...input, narrative: { ...input.narrative, sections: [{ ...input.narrative.sections[0], body: "<script>alert(1)</script>" }] } });
    expect(rendered.html).not.toContain("<script>alert");
  });
});
