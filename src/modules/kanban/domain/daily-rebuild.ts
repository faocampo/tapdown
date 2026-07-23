import { bucketDate } from "./metrics";
import type { ClassOfService, DataQuality } from "./types";

export interface RebuildTransition {
  toStateId: string;
  occurredAt: string | Date;
}

export interface RebuildFlowRun {
  workspaceId: string;
  teamId: string;
  workflowId: string;
  classOfService: ClassOfService;
  committedAt: string | Date;
  deliveredAt?: string | Date | null;
  cancelledAt?: string | Date | null;
  blockedTimeSeconds: number;
  blocked: boolean;
  dataQuality: DataQuality;
  initialStateId?: string;
  transitions: RebuildTransition[];
}

export interface RebuiltDailyMetric {
  workspaceId: string;
  teamId: string;
  workflowId: string;
  reportingDate: string;
  stateId: string;
  classOfService: ClassOfService;
  endOfDayWip: number;
  arrivals: number;
  commitments: number;
  deliveries: number;
  cancellations: number;
  blockedItems: number;
  accumulatedBlockedSeconds: number;
  dataQuality: DataQuality;
}

const qualityRank: Record<DataQuality, number> = { exact: 0, estimated: 1, unavailable: 2 };

function worseQuality(left: DataQuality, right: DataQuality): DataQuality {
  return qualityRank[left] >= qualityRank[right] ? left : right;
}

function localDate(value: string | Date, timezone: string) {
  return bucketDate(value, timezone);
}

function dateParts(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

function nextDate(value: string) {
  const parts = dateParts(value);
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  return next.toISOString().slice(0, 10);
}

function datesBetween(from: string, to: string) {
  const dates: string[] = [];
  let cursor = from;
  while (cursor <= to) { dates.push(cursor); cursor = nextDate(cursor); }
  return dates;
}

function stateAt(run: RebuildFlowRun, date: string, timezone: string) {
  const ordered = [...run.transitions].sort((left, right) => new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime());
  let state = run.initialStateId;
  for (const transition of ordered) {
    if (localDate(transition.occurredAt, timezone) > date) break;
    state = transition.toStateId;
  }
  return state;
}

/**
 * Rebuild daily dimensions from immutable flow-run evidence. The function is
 * pure so workers can retry the same dataset and produce byte-equivalent rows.
 */
export function rebuildDailyMetrics(input: { runs: RebuildFlowRun[]; timezone: string; from: Date; to: Date }) {
  const fromDate = localDate(input.from, input.timezone);
  const toDate = localDate(input.to, input.timezone);
  const rows = new Map<string, RebuiltDailyMetric>();
  const dates = datesBetween(fromDate, toDate);

  for (const run of input.runs) {
    const committedDate = localDate(run.committedAt, input.timezone);
    const terminal = run.deliveredAt ?? run.cancelledAt;
    const terminalDate = terminal ? localDate(terminal, input.timezone) : null;
    const firstDate = committedDate < fromDate ? fromDate : committedDate;
    const lastDate = terminalDate && terminalDate < toDate ? terminalDate : toDate;
    if (lastDate < firstDate) continue;
    for (const date of dates) {
      if (date < firstDate || date > lastDate) continue;
      const stateId = stateAt(run, date, input.timezone);
      if (!stateId) continue;
      const activeAtEndOfDay = committedDate <= date && (!terminalDate || terminalDate > date);
      const key = `${date}:${stateId}:${run.classOfService}`;
      const row = rows.get(key) ?? {
        workspaceId: run.workspaceId, teamId: run.teamId, workflowId: run.workflowId, reportingDate: date,
        stateId, classOfService: run.classOfService, endOfDayWip: 0, arrivals: 0, commitments: 0,
        deliveries: 0, cancellations: 0, blockedItems: 0, accumulatedBlockedSeconds: 0, dataQuality: "exact",
      };
      row.endOfDayWip += activeAtEndOfDay ? 1 : 0;
      row.blockedItems += activeAtEndOfDay && run.blocked ? 1 : 0;
      row.accumulatedBlockedSeconds += run.blockedTimeSeconds;
      row.dataQuality = worseQuality(row.dataQuality, run.dataQuality);
      if (date === committedDate) { row.arrivals += 1; row.commitments += 1; }
      if (terminalDate === date) {
        if (run.deliveredAt) row.deliveries += 1;
        if (run.cancelledAt) row.cancellations += 1;
      }
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort((left, right) => `${left.reportingDate}:${left.stateId}:${left.classOfService}`.localeCompare(`${right.reportingDate}:${right.stateId}:${right.classOfService}`));
}
