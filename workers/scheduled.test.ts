import { describe, expect, it } from "vitest";
import { enqueueScheduledSignals } from "./scheduled";
describe("scheduled worker signals", () => {
  it("is a no-op outside persistent mode", async () => { const original = process.env.KANBAN_PERSISTENCE_MODE; delete process.env.KANBAN_PERSISTENCE_MODE; await expect(enqueueScheduledSignals(new Date())).resolves.toBe(0); if (original) process.env.KANBAN_PERSISTENCE_MODE = original; });
});
