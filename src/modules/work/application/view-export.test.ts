import { describe, expect, it } from "vitest";
import { csvCell } from "./view-export";

describe("saved-view CSV export", () => {
  it("quotes values and escapes embedded quotes", () => {
    expect(csvCell("A \"quoted\" title")).toBe("\"A \"\"quoted\"\" title\"");
  });

  it.each(["=1+1", "+SUM(A1:A2)", "-2+3", "@IMPORTXML()", " \t=cmd"])(
    "neutralizes spreadsheet formula input %s",
    (value) => {
      expect(csvCell(value)).toBe(`"'${value}"`);
    },
  );

  it("preserves ordinary values", () => {
    expect(csvCell("WEB-251")).toBe("\"WEB-251\"");
    expect(csvCell(3)).toBe("\"3\"");
    expect(csvCell(null)).toBe("\"\"");
  });
});
