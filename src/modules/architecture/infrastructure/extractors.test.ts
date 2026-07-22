import { describe, expect, it } from "vitest";
import { extractArchitectureSnapshot } from "./extractors";
describe("architecture extractors", () => {
  it("produces deterministic evidence-backed graph data", () => { const input = { revision: "r1", prismaSchema: "model User {}\nmodel Issue {}", openApi: { paths: { "/api/issues": {} } }, kubernetes: "kind: Deployment\nmetadata:\n  name: web" }; const first = extractArchitectureSnapshot(input); expect(extractArchitectureSnapshot(input)).toEqual(first); expect(first.components.map((component) => component.key)).toEqual(["api.api-issues", "db.issue", "db.user", "runtime.web"]); expect(first.relationships).toHaveLength(2); });
});
