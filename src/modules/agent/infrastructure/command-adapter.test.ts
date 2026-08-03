import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { commandAdapterForTests } from "./command-adapter";

const execFileAsync = promisify(execFile);
const environmentKeys = ["CURVE_AGENT_EXECUTABLE", "CURVE_AGENT_ALLOWED_ROOT", "CURVE_AGENT_ARTIFACT_ROOT"] as const;

describe("command agent adapter isolation", () => {
  const previous = Object.fromEntries(environmentKeys.map((key) => [key, process.env[key]]));
  let repositoryRoot: string | undefined;

  afterEach(async () => {
    for (const key of environmentKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    if (repositoryRoot) await rm(repositoryRoot, { recursive: true, force: true });
    repositoryRoot = undefined;
  });

  it("runs in a detached pinned worktree and removes it during cleanup", async () => {
    repositoryRoot = await mkdtemp(`${tmpdir()}/curve-agent-adapter-`);
    await execFileAsync("git", ["init", repositoryRoot]);
    await execFileAsync("git", ["-C", repositoryRoot, "config", "user.email", "curve-test@example.invalid"]);
    await execFileAsync("git", ["-C", repositoryRoot, "config", "user.name", "Curve Test"]);
    await writeFile(`${repositoryRoot}/README.md`, "fixture\n");
    await execFileAsync("git", ["-C", repositoryRoot, "add", "README.md"]);
    await execFileAsync("git", ["-C", repositoryRoot, "commit", "-m", "fixture"]);
    process.env.CURVE_AGENT_EXECUTABLE = "/usr/bin/true";
    process.env.CURVE_AGENT_ALLOWED_ROOT = repositoryRoot;
    process.env.CURVE_AGENT_ARTIFACT_ROOT = `${repositoryRoot}/artifacts`;
    const adapter = commandAdapterForTests();
    const handle = await adapter.start((await adapter.prepare({ runId: "run-isolation", workspaceId: "workspace", repositoryUrl: "file:///fixture", sourceRevision: "HEAD", filesystemRoot: repositoryRoot, taskPacket: { title: "fixture" }, allowedCommands: ["git"], deniedPaths: [".env"], allowExternalNetwork: false, maxRuntimeSec: 30, maxBudgetCents: 10 })).preparedId);
    await adapter.stream(handle, async () => undefined);
    await expect(adapter.verifyCompletion(handle)).resolves.toMatchObject({ verified: true });
    await expect(adapter.collectArtifacts(handle)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ kind: "commit" })]));
    await adapter.cleanup?.(handle);
    await expect(readdir(repositoryRoot, { withFileTypes: true })).resolves.not.toEqual(expect.arrayContaining([expect.objectContaining({ name: expect.stringContaining(".curve-agent-worktree-run-isolation-") })]));
  }, 20_000);
});
