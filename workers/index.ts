export interface Job<T = unknown> { id: string; type: string; attempt: number; workspaceId: string; payload: T }
export interface JobContext { log: (event: Record<string, unknown>) => void; markCompleted: (id: string) => Promise<void>; markFailed: (id: string, error: string, retryAt?: Date) => Promise<void> }

const handlers: Record<string, (job: Job, context: JobContext) => Promise<void>> = {
  "progress.recalculate": async (job, context) => context.log({ event: "progress_recalculation_requested", workspace_id: job.workspaceId, job_id: job.id }),
  "search.index": async (job, context) => context.log({ event: "search_index_requested", workspace_id: job.workspaceId, job_id: job.id }),
  "gitlab.event": async (job, context) => context.log({ event: "gitlab_event_processing", workspace_id: job.workspaceId, job_id: job.id }),
  "slack.delivery": async (job, context) => context.log({ event: "slack_delivery_processing", workspace_id: job.workspaceId, job_id: job.id }),
  "ai.proposal": async (job, context) => context.log({ event: "ai_proposal_processing", workspace_id: job.workspaceId, job_id: job.id }),
};

export async function processJob(job: Job, context: JobContext) {
  const handler = handlers[job.type];
  if (!handler) { await context.markFailed(job.id, `Unknown job type: ${job.type}`); return; }
  try { await handler(job, context); await context.markCompleted(job.id); }
  catch (error) {
    const message = error instanceof Error ? error.message : "Unknown worker error";
    const retryAt = job.attempt < 8 ? new Date(Date.now() + Math.min(300_000, 1_000 * 2 ** job.attempt)) : undefined;
    await context.markFailed(job.id, message, retryAt);
  }
}
