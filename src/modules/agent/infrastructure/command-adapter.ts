import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { AgentProviderAdapter, type ProviderArtifact, type ProviderEvent, type ProviderHandle, type ProviderRunContext, registerAgentProviderAdapter } from "../domain/provider";

type Prepared = ProviderRunContext & { taskDirectory: string; taskFile: string; executable: string; repositoryRoot: string; worktreePath: string };
type ProcessHandle = ProviderHandle & { child: ChildProcess; prepared: Prepared; exitCode: number | null; signal: NodeJS.Signals | null; finished: Promise<void> };

const preparedRuns = new Map<string, Prepared>();
const activeRuns = new Map<string, ProcessHandle>();

function configuredExecutable() {
  const executable = process.env.CURVE_AGENT_EXECUTABLE?.trim();
  if (!executable) throw new Error("CURVE_AGENT_EXECUTABLE is required to enable the configured agent adapter.");
  if (!isAbsolute(executable)) throw new Error("CURVE_AGENT_EXECUTABLE must be an absolute executable path.");
  return executable;
}

function allowedRoot() {
  const root = process.env.CURVE_AGENT_ALLOWED_ROOT?.trim();
  if (!root) throw new Error("CURVE_AGENT_ALLOWED_ROOT is required to enable the configured agent adapter.");
  return resolve(root);
}

function artifactRoot() {
  const root = process.env.CURVE_AGENT_ARTIFACT_ROOT?.trim();
  if (!root) throw new Error("CURVE_AGENT_ARTIFACT_ROOT is required to enable the configured agent adapter.");
  return assertRepositoryScope(root);
}

function assertRepositoryScope(filesystemRoot: string) {
  const root = allowedRoot();
  const candidate = resolve(filesystemRoot);
  const outside = relative(root, candidate).startsWith("..") || isAbsolute(relative(root, candidate));
  if (outside) throw new Error("The agent filesystem root is outside the configured execution boundary.");
  return candidate;
}

function lineEvents(output: string, type: ProviderEvent["type"] = "log") {
  return output.split(/\r?\n/).filter(Boolean).map((text): ProviderEvent => ({ type, payload: { text }, occurredAt: new Date().toISOString() }));
}

function runCommand(command: string, args: string[], cwd: string, timeoutMs = 30_000) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, shell: false, env: { NODE_ENV: process.env.NODE_ENV ?? "production", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", LANG: "C", LC_ALL: "C" } });
    if (!child.stdout || !child.stderr) { reject(new Error("Command streams are unavailable.")); return; }
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`Command timed out: ${basename(command)}`)); }, timeoutMs);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => { clearTimeout(timer); resolvePromise({ code: code ?? 1, stdout, stderr }); });
  });
}

class CommandAgentAdapter implements AgentProviderAdapter {
  readonly provider: string;

  constructor(provider: string) { this.provider = provider; }

  async prepare(context: ProviderRunContext) {
    const repositoryRoot = assertRepositoryScope(context.filesystemRoot);
    const executable = configuredExecutable();
    const safeRunId = context.runId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const taskDirectory = await mkdtemp(`${tmpdir()}/curve-agent-${safeRunId}-`);
    const taskFile = `${taskDirectory}/task-packet.json`;
    const worktreePath = await mkdtemp(`${allowedRoot()}/.curve-agent-worktree-${safeRunId}-`);
    await rm(worktreePath, { recursive: true, force: true });
    const worktree = await runCommand("git", ["worktree", "add", "--detach", worktreePath, context.sourceRevision], repositoryRoot, Math.max(30_000, context.maxRuntimeSec * 1_000));
    if (worktree.code !== 0) {
      await rm(taskDirectory, { recursive: true, force: true });
      await rm(worktreePath, { recursive: true, force: true });
      throw new Error(worktree.stderr || "Unable to provision a detached agent worktree.");
    }
    try {
      await writeFile(taskFile, JSON.stringify({ runId: context.runId, workspaceId: context.workspaceId, repositoryUrl: context.repositoryUrl, sourceRevision: context.sourceRevision, filesystemRoot: worktreePath, taskPacket: context.taskPacket ?? null, policy: { allowedCommands: context.allowedCommands, deniedPaths: context.deniedPaths, allowExternalNetwork: context.allowExternalNetwork, maxRuntimeSec: context.maxRuntimeSec, maxBudgetCents: context.maxBudgetCents } }, null, 2), { mode: 0o600 });
    } catch (error) {
      await runCommand("git", ["worktree", "remove", "--force", worktreePath], repositoryRoot).catch(() => undefined);
      await rm(taskDirectory, { recursive: true, force: true });
      throw error;
    }
    const preparedId = `${context.runId}:${taskDirectory}`;
    preparedRuns.set(preparedId, { ...context, filesystemRoot: worktreePath, repositoryRoot, worktreePath, taskDirectory, taskFile, executable });
    return { preparedId };
  }

  async start(preparedId: string): Promise<ProcessHandle> {
    const prepared = preparedRuns.get(preparedId);
    if (!prepared) throw new Error("The prepared agent run is no longer available.");
    const child = spawn(prepared.executable, [prepared.taskFile], { cwd: prepared.filesystemRoot, shell: false, env: { NODE_ENV: process.env.NODE_ENV ?? "production", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp", LANG: "C", LC_ALL: "C", CURVE_AGENT_TASK_PACKET: prepared.taskFile, CURVE_AGENT_RUN_ID: prepared.runId } });
    if (!child.stdout || !child.stderr || !child.stdin) throw new Error("Agent process streams are unavailable.");
    const handle = { providerRunId: preparedId, child, prepared, exitCode: null, signal: null, finished: Promise.resolve() } as ProcessHandle;
    handle.finished = new Promise<void>((resolvePromise, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => { handle.exitCode = code; handle.signal = signal; resolvePromise(); });
      const timeout = setTimeout(() => child.kill("SIGTERM"), Math.max(1, prepared.maxRuntimeSec) * 1_000);
      child.once("close", () => clearTimeout(timeout));
    });
    activeRuns.set(prepared.runId, handle);
    return handle;
  }

  async stream(handle: ProviderHandle, onEvent: (event: ProviderEvent) => Promise<void>) {
    const processHandle = activeRuns.get(handle.providerRunId.split(":")[0]) ?? handle as ProcessHandle;
    const child = processHandle.child;
    if (!child.stdout || !child.stderr) throw new Error("Agent process streams are unavailable.");
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    await processHandle.finished;
    for (const event of lineEvents(stdout)) await onEvent(event);
    for (const event of lineEvents(stderr)) await onEvent({ ...event, payload: { ...event.payload, stream: "stderr" } });
    await onEvent({ type: processHandle.exitCode === 0 ? "completed" : "failed", payload: { exitCode: processHandle.exitCode, signal: processHandle.signal }, occurredAt: new Date().toISOString() });
  }

  async ask(handle: ProviderHandle, question: string) { const processHandle = activeRuns.get(handle.providerRunId.split(":")[0]); if (!processHandle?.child.stdin?.writable) throw new Error("The configured agent process cannot accept input."); processHandle.child.stdin.write(`${question}\n`); }
  async approve() { throw new Error("The configured command adapter requires approvals to be handled by Curve before execution."); }
  async cancel(handle: ProviderHandle) { activeRuns.get(handle.providerRunId.split(":")[0])?.child.kill("SIGTERM"); }

  async collectArtifacts(handle: ProviderHandle): Promise<ProviderArtifact[]> {
    const processHandle = activeRuns.get(handle.providerRunId.split(":")[0]) ?? handle as ProcessHandle;
    const prepared = processHandle.prepared;
    const artifacts: ProviderArtifact[] = [];
    try {
      const head = await runCommand("git", ["rev-parse", "HEAD"], prepared.filesystemRoot);
      if (head.code !== 0) throw new Error(head.stderr || "Unable to resolve the resulting commit.");
      const commit = head.stdout.trim();
      artifacts.push({ kind: "commit", uri: `git:${commit}`, checksum: createHash("sha256").update(commit).digest("hex"), metadata: { revision: commit } });
      const diff = await runCommand("git", ["diff", "--binary", `${prepared.sourceRevision}..${commit}`], prepared.filesystemRoot);
      if (diff.code !== 0) throw new Error(diff.stderr || "Unable to collect the resulting patch.");
      const patch = diff.stdout;
      const patchDirectory = `${artifactRoot()}/${prepared.runId}`;
      await mkdir(patchDirectory, { recursive: true, mode: 0o700 });
      const patchPath = `${patchDirectory}/result.patch`;
      await writeFile(patchPath, patch, { mode: 0o600 });
      artifacts.push({ kind: "patch", uri: patchPath, checksum: createHash("sha256").update(patch).digest("hex"), metadata: { bytes: Buffer.byteLength(patch), baseRevision: prepared.sourceRevision, resultingRevision: commit } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to collect Git artifacts.";
      artifacts.push({ kind: "failure", uri: `agent://${prepared.runId}/artifact-error`, checksum: createHash("sha256").update(message).digest("hex"), metadata: { reason: message } });
    }
    return artifacts;
  }

  async verifyCompletion(handle: ProviderHandle) {
    const processHandle = activeRuns.get(handle.providerRunId.split(":")[0]) ?? handle as ProcessHandle;
    await processHandle.finished;
    if (processHandle.exitCode !== 0) return { verified: false, reason: `Configured agent exited with code ${processHandle.exitCode ?? "unknown"}.` };
    try { const head = await runCommand("git", ["rev-parse", "HEAD"], processHandle.prepared.filesystemRoot); if (head.code !== 0 || !head.stdout.trim()) return { verified: false, reason: "No resulting Git commit was found." }; return { verified: true }; }
    catch (error) { return { verified: false, reason: error instanceof Error ? error.message : "Unable to verify the resulting commit." }; }
  }

  async cleanup(handle: ProviderHandle) { const processHandle = activeRuns.get(handle.providerRunId.split(":")[0]); if (processHandle) { activeRuns.delete(processHandle.prepared.runId); preparedRuns.delete(handle.providerRunId); await runCommand("git", ["worktree", "remove", "--force", processHandle.prepared.worktreePath], processHandle.prepared.repositoryRoot).catch(() => undefined); await rm(processHandle.prepared.taskDirectory, { recursive: true, force: true }); } }
}

export function registerConfiguredAgentAdapters() {
  if (process.env.CURVE_AGENT_EXECUTABLE && process.env.CURVE_AGENT_ALLOWED_ROOT && process.env.CURVE_AGENT_ARTIFACT_ROOT) for (const provider of ["command", "codex", "claude_code"]) registerAgentProviderAdapter(new CommandAgentAdapter(provider));
}

export function commandAdapterForTests() { return new CommandAgentAdapter("command"); }
