import { describe, expect, it } from "vitest";
import { contrastTextColor } from "./domain";

describe("domain presentation", () => {
  it("selects a contrasting avatar foreground for light and dark colors", () => {
    expect(contrastTextColor("#22c55e")).toBe("#000000");
    expect(contrastTextColor("#f97316")).toBe("#000000");
    expect(contrastTextColor("#4f46b8")).toBe("#ffffff");
  });

  it("uses a safe fallback for non-hex colors", () => {
    expect(contrastTextColor("var(--accent)")).toBe("#ffffff");
  });
});
