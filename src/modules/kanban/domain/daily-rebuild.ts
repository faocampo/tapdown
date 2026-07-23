import { bucketDate } from "./metrics";
import {
  buildFlowIntervals,
  intersectIntervals,
  intervalSeconds,
  stateAt,
  type EvidenceBlock,
  type EvidenceFlowKind,
  type EvidenceTransition,
  type FlowIntervalSummary,
} from "./flow-intervals";
import type { ClassOfService, DataQuality } from "./types";

export interface RebuildFlowRun {
  workspaceId: string;
  teamId: string;
  workflowId: string;
  classOfService: ClassOfService;
  committedAt: string | Date;
  deliveredAt?: string | Date | null;
  cancelledAt?: string | Date | null;
  dataQuality: DataQuality;
  initialStateId?: string;
  transitions: EvidenceTransition[];
  stateKinds: Record<string, EvidenceFlowKind>;
  blocks: EvidenceBlock[];
}

export interface RebuildArrival {
  workspaceId: string;
  teamId: string;
  workflowId: string;
  stateId: string;
  classOfService: ClassOfService;
  occurredAt: string | Date;
  dataQuality: DataQuality;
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

function dateParts(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

export function nextLocalDate(value: string) {
  const parts = dateParts(value);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1)).toISOString().slice(0, 10);
}

export function zonedStartOfDay(value: string, timezone: string) {
  const target = dateParts(value);
  const desired = Date.UTC(target.year, target.month - 1, target.day);
  let candidate = desired;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = formatter.formatToParts(new Date(candidate));
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((entry) => entry.type === type)?.value);
    const represented = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
    const adjustment = desired - represented;
    candidate += adjustment;
    if (adjustment === 0) break;
  }
  return new Date(candidate);
}

function datesBetween(from: string, to: string) {
  const dates: string[] = [];
  for (let cursor = from; cursor <= to; cursor = nextLocalDate(cursor)) dates.push(cursor);
  return dates;
}

function summaryState(summary: FlowIntervalSummary, value: Date) {
  return stateAt(summary, value) ?? summary.stateIntervals.at(-1);
}

export function rebuildDailyMetrics(input: {
  runs: RebuildFlowRun[];
  arrivals?: RebuildArrival[];
  timezone: string;
  from: Date;
  to: Date;
}) {
  const fromDate = bucketDate(input.from, input.timezone);
  const toDate = bucketDate(input.to, input.timezone);
  const observationExclusive = new Date(input.to.getTime() + 1);
  const rows = new Map<string, RebuiltDailyMetric>();
  const dates = datesBetween(fromDate, toDate);
  const ensureRow = (value: {
    workspaceId: string;
    teamId: string;
    workflowId: string;
    reportingDate: string;
    stateId: string;
    classOfService: ClassOfService;
    dataQuality: DataQuality;
  }) => {
    const key = `${value.reportingDate}:${value.stateId}:${value.classOfService}`;
    const row = rows.get(key) ?? {
      ...value,
      endOfDayWip: 0,
      arrivals: 0,
      commitments: 0,
      deliveries: 0,
      cancellations: 0,
      blockedItems: 0,
      accumulatedBlockedSeconds: 0,
    };
    row.dataQuality = worseQuality(row.dataQuality, value.dataQuality);
    rows.set(key, row);
    return row;
  };

  for (const arrival of input.arrivals ?? []) {
    const reportingDate = bucketDate(arrival.occurredAt, input.timezone);
    if (reportingDate < fromDate || reportingDate > toDate) continue;
    ensureRow({ ...arrival, reportingDate }).arrivals += 1;
  }

  for (const run of input.runs) {
    const summary = buildFlowIntervals(run, observationExclusive);
    const terminal = run.deliveredAt ?? run.cancelledAt;
    const committedDate = bucketDate(run.committedAt, input.timezone);
    const terminalDate = terminal ? bucketDate(terminal, input.timezone) : null;
    const commitmentState = summaryState(summary, new Date(Math.min(summary.end.getTime(), summary.start.getTime() + 1)));
    if (commitmentState && committedDate >= fromDate && committedDate <= toDate) {
      ensureRow({ ...run, reportingDate: committedDate, stateId: commitmentState.stateId }).commitments += 1;
    }
    if (terminal && terminalDate && terminalDate >= fromDate && terminalDate <= toDate) {
      const terminalState = summaryState(summary, new Date(Math.max(summary.start.getTime(), summary.end.getTime() - 1)));
      if (terminalState) {
        const row = ensureRow({ ...run, reportingDate: terminalDate, stateId: terminalState.stateId });
        if (run.deliveredAt && run.dataQuality === "exact") row.deliveries += 1;
        if (run.cancelledAt) row.cancellations += 1;
      }
    }

    for (const reportingDate of dates) {
      const dayStart = zonedStartOfDay(reportingDate, input.timezone);
      const dayEnd = zonedStartOfDay(nextLocalDate(reportingDate), input.timezone);
      const observedEnd = new Date(Math.min(dayEnd.getTime(), observationExclusive.getTime()));
      if (observedEnd <= dayStart || summary.start >= observedEnd) continue;
      const terminalAt = terminal ? new Date(terminal) : null;
      const activeAtObservation = summary.start < observedEnd && (!terminalAt || terminalAt >= observedEnd);
      const observationPoint = new Date(Math.max(dayStart.getTime(), observedEnd.getTime() - 1));
      const observedState = activeAtObservation ? summaryState(summary, observationPoint) : undefined;
      if (observedState) {
        const row = ensureRow({ ...run, reportingDate, stateId: observedState.stateId });
        row.endOfDayWip += 1;
        if (summary.blockedIntervals.some((interval) => interval.start <= observationPoint && observationPoint < interval.end)) row.blockedItems += 1;
      }

      const dayInterval = { start: dayStart, end: observedEnd };
      for (const stateInterval of summary.stateIntervals) {
        const stateDay = intersectIntervals(stateInterval, dayInterval);
        if (!stateDay) continue;
        let blockedSeconds = 0;
        for (const block of summary.blockedIntervals) {
          const overlap = intersectIntervals(stateDay, block);
          if (overlap) blockedSeconds += intervalSeconds(overlap);
        }
        if (blockedSeconds > 0) {
          ensureRow({ ...run, reportingDate, stateId: stateInterval.stateId }).accumulatedBlockedSeconds += blockedSeconds;
        }
      }
    }
  }

  return [...rows.values()].sort((left, right) =>
    `${left.reportingDate}:${left.stateId}:${left.classOfService}`.localeCompare(`${right.reportingDate}:${right.stateId}:${right.classOfService}`),
  );
}
