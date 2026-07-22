import { describe, expect, it } from "vitest";
import { generateC4View } from "./c4";
describe("C4 views", () => { it("returns accessible SVG and tabular nodes", () => { const view = generateC4View("container", [{ key: "web", name: "<Web>", kind: "container" }], []); expect(view.svg).toContain('role="img"'); expect(view.svg).toContain("&lt;Web&gt;"); expect(view.nodes).toHaveLength(1); }); });
