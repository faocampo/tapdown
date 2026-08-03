import { describe, expect, it } from "vitest";
import { menuTargetIndex } from "./menu-navigation";

describe("menuTargetIndex", () => {
  it("wraps arrow navigation and handles menu boundaries", () => {
    expect(menuTargetIndex("ArrowDown", 2, 3)).toBe(0);
    expect(menuTargetIndex("ArrowUp", 0, 3)).toBe(2);
    expect(menuTargetIndex("Home", 1, 3)).toBe(0);
    expect(menuTargetIndex("End", 1, 3)).toBe(2);
    expect(menuTargetIndex("Enter", 0, 3)).toBeNull();
  });
});
