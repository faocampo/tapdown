import { describe, expect, it } from "vitest";
import { analyzeClickUpChunk, clickUpManifestSchema, MAX_CLICKUP_RECORDS } from "./clickup";

describe("ClickUp import worker contract", () => {
  it("bounds record count and every retained string", () => {
    expect(() => clickUpManifestSchema.parse({ records: Array.from({ length: MAX_CLICKUP_RECORDS + 1 }, (_, index) => ({ externalId: String(index), type: "space", name: "Name" })) })).toThrow();
    expect(() => clickUpManifestSchema.parse({ records: [{ externalId: "1", type: "space", name: "x".repeat(501) }] })).toThrow();
  });

  it("produces deterministic resumable checkpoints and bounded error evidence", () => {
    const manifest = clickUpManifestSchema.parse({
      records: [
        { externalId: "space-1", type: "space", name: "Space" },
        { externalId: "task-1", type: "task", name: "Task" },
        { externalId: "task-1", type: "task", name: "Duplicate", teamKey: "web" },
      ],
    });
    const initial = { nextIndex: 0, counts: { space: 0, list: 0, task: 0, subtask: 0 }, errors: [], errorCount: 0, seenKeys: [] };
    const first = analyzeClickUpChunk(manifest, initial, 2);
    expect(first).toMatchObject({ nextIndex: 2, counts: { space: 1, task: 1 }, errorCount: 1 });
    const completed = analyzeClickUpChunk(manifest, first, 2);
    expect(completed).toMatchObject({ nextIndex: 3, counts: { space: 1, task: 2 }, errorCount: 2 });
    expect(completed.errors.map((error) => error.code)).toEqual(["TEAM_REQUIRED", "DUPLICATE_SOURCE_ID"]);
  });
});
