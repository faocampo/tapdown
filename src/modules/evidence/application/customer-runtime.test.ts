import { describe, expect, it } from "vitest";
import { customerSchema, evidenceSchema } from "./customer-schemas";
describe("customer evidence contracts", () => {
  it("requires an explicit consent class", () => { expect(() => customerSchema.parse({ name: "Acme" })).toThrow(); });
  it("requires a source kind and quote", () => { expect(() => evidenceSchema.parse({ sensitivity: "internal" })).toThrow(); expect(evidenceSchema.parse({ kind: "request", quote: "Please improve search", sensitivity: "customer_approved" }).sensitivity).toBe("customer_approved"); });
});
