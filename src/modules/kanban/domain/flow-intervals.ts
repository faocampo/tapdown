import type { DataQuality } from "./types";

export type EvidenceFlowKind = "queue" | "active" | "finished";

export interface EvidenceTransition {
  fromStateId?: string | null;
  toStateId: string;
  occurredAt: string | Date;
}

export interface EvidenceBlock {
  startedAt: string | Date;
  resolvedAt?: string | Date | null;
}

export interface EvidenceFlowRun {
  committedAt: string | Date;
  deliveredAt?: string | Date | null;
  cancelledAt?: string | Date | null;
  initialStateId?: string | null;
  transitions: EvidenceTransition[];
  stateKinds: Record<string, EvidenceFlowKind>;
  blocks: EvidenceBlock[];
  dataQuality: DataQuality;
}

export interface TimeInterval {
  start: Date;
  end: Date;
}

export interface StateInterval extends TimeInterval {
  stateId: string;
  flowKind: EvidenceFlowKind;
}

export interface FlowIntervalSummary {
  start: Date;
  end: Date;
  stateIntervals: StateInterval[];
  blockedIntervals: TimeInterval[];
  cycleTimeSeconds: number;
  activeStateSeconds: number;
  waitingStateSeconds: number;
  blockedSeconds: number;
  activeTouchSeconds: number;
  dataQuality: DataQuality;
}

function instant(value: string | Date) {
  const result = new Date(value);
  if (!Number.isFinite(result.getTime())) throw new Error("Flow evidence contains an invalid timestamp.");
  return result;
}

export function intervalSeconds(interval: TimeInterval) {
  return Math.max(0, Math.floor((interval.end.getTime() - interval.start.getTime()) / 1_000));
}

export function intersectIntervals(left: TimeInterval, right: TimeInterval): TimeInterval | null {
  const start = new Date(Math.max(left.start.getTime(), right.start.getTime()));
  const end = new Date(Math.min(left.end.getTime(), right.end.getTime()));
  return end > start ? { start, end } : null;
}

export function mergeIntervals(intervals: TimeInterval[]) {
  const ordered = intervals
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start.getTime() - right.start.getTime() || left.end.getTime() - right.end.getTime());
  const merged: TimeInterval[] = [];
  for (const interval of ordered) {
    const current = merged.at(-1);
    if (!current || interval.start > current.end) {
      merged.push({ start: new Date(interval.start), end: new Date(interval.end) });
      continue;
    }
    if (interval.end > current.end) current.end = new Date(interval.end);
  }
  return merged;
}

export function buildFlowIntervals(run: EvidenceFlowRun, now = new Date()): FlowIntervalSummary {
  const start = instant(run.committedAt);
  const terminal = run.deliveredAt ?? run.cancelledAt;
  const observedAt = new Date(now);
  const requestedEnd = terminal
    ? new Date(Math.min(instant(terminal).getTime(), observedAt.getTime()))
    : observedAt;
  const end = requestedEnd < start ? new Date(start) : requestedEnd;
  const transitions = [...run.transitions]
    .map((transition) => ({ ...transition, occurredAt: instant(transition.occurredAt) }))
    .filter((transition) => transition.occurredAt <= end)
    .sort((left, right) => left.occurredAt.getTime() - right.occurredAt.getTime());

  let stateId = run.initialStateId ?? transitions[0]?.fromStateId ?? transitions[0]?.toStateId;
  let cursor = new Date(start);
  const stateIntervals: StateInterval[] = [];
  for (const transition of transitions) {
    if (transition.occurredAt <= start) {
      stateId = transition.toStateId;
      continue;
    }
    if (stateId && transition.occurredAt > cursor) {
      stateIntervals.push({
        stateId,
        flowKind: run.stateKinds[stateId] ?? "queue",
        start: new Date(cursor),
        end: new Date(transition.occurredAt),
      });
    }
    stateId = transition.toStateId;
    cursor = new Date(transition.occurredAt);
  }
  if (stateId && end > cursor) {
    stateIntervals.push({
      stateId,
      flowKind: run.stateKinds[stateId] ?? "queue",
      start: new Date(cursor),
      end: new Date(end),
    });
  }

  const blockedIntervals = mergeIntervals(run.blocks.map((block) => {
    const blockStart = instant(block.startedAt);
    const blockEnd = block.resolvedAt ? instant(block.resolvedAt) : end;
    return {
      start: new Date(Math.max(start.getTime(), blockStart.getTime())),
      end: new Date(Math.min(end.getTime(), blockEnd.getTime())),
    };
  }));
  const activeIntervals = stateIntervals.filter((interval) => interval.flowKind === "active");
  const activeStateSeconds = activeIntervals.reduce((sum, interval) => sum + intervalSeconds(interval), 0);
  const waitingStateSeconds = stateIntervals.filter((interval) => interval.flowKind === "queue").reduce((sum, interval) => sum + intervalSeconds(interval), 0);
  const blockedSeconds = blockedIntervals.reduce((sum, interval) => sum + intervalSeconds(interval), 0);
  const activeBlockedSeconds = activeIntervals.reduce((sum, active) => sum + blockedIntervals.reduce((blocked, interval) => {
    const intersection = intersectIntervals(active, interval);
    return blocked + (intersection ? intervalSeconds(intersection) : 0);
  }, 0), 0);

  return {
    start,
    end,
    stateIntervals,
    blockedIntervals,
    cycleTimeSeconds: intervalSeconds({ start, end }),
    activeStateSeconds,
    waitingStateSeconds,
    blockedSeconds,
    activeTouchSeconds: Math.max(0, activeStateSeconds - activeBlockedSeconds),
    dataQuality: run.dataQuality,
  };
}

export function stateAt(summary: FlowIntervalSummary, value: string | Date) {
  const timestamp = instant(value).getTime();
  const match = summary.stateIntervals.find((interval) => interval.start.getTime() <= timestamp && timestamp < interval.end.getTime());
  if (match) return match;
  if (timestamp === summary.end.getTime()) return summary.stateIntervals.at(-1);
  return undefined;
}
