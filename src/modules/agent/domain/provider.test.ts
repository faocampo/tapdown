import { describe, expect, it } from "vitest";
import { redactAgentText, validateExecutionCommand } from "./provider";
describe("agent provider safety primitives", () => {
  it("enforces command and path policy", () => { expect(validateExecutionCommand("npm test", { allowedCommands: ["npm"], deniedPaths: [".env"] }).allowed).toBe(true); expect(validateExecutionCommand("curl https://example.com", { allowedCommands: ["npm"], deniedPaths: [] }).allowed).toBe(false); expect(validateExecutionCommand("npm run build .env", { allowedCommands: ["npm"], deniedPaths: [".env"] }).allowed).toBe(false); });
  it("redacts common credentials from provider events", () => { expect(redactAgentText("token=secret-value sk-abcdefghijklmnop")).toBe("token=[REDACTED] [REDACTED]"); });
});
