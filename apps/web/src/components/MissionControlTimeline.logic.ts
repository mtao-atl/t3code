import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";

import type { Thread } from "../types";

export interface RunSpan {
  /** Server-clock ms. `null` when no start time was reported. */
  readonly start: number | null;
  /** Server-clock ms. `null` while the run is still open. */
  readonly end: number | null;
  readonly waitingFrom: number | null;
}

export const needsUser = (status: ThreadListStatus) =>
  status === "approval" || status === "input" || status === "action" || status === "request";

const time = (value: string | null | undefined) => {
  const ms = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
};

/** The latest run's reported times. A thread shell carries no earlier runs. */
export function runSpan(item: {
  readonly thread: Pick<Thread, "pendingUserInputAt"> & {
    readonly latestRun: Pick<
      NonNullable<Thread["latestRun"]>,
      "startedAt" | "requestedAt" | "completedAt"
    > | null;
  };
  readonly status: ThreadListStatus;
  readonly completed: boolean;
  readonly timestamp: string;
}): RunSpan | null {
  const { thread, status } = item;
  const waitingFrom = needsUser(status) ? time(thread.pendingUserInputAt) : null;
  const run = thread.latestRun;
  if (run) {
    const end = time(run.completedAt);
    if (run.completedAt !== null && end === null) return null;
    return { start: time(run.startedAt) ?? time(run.requestedAt), end, waitingFrom };
  }
  // Provider-native children have no run. Their parent reports only the finish time.
  if (item.completed || status === "failed") {
    const end = time(item.timestamp);
    return end === null ? null : { start: null, end, waitingFrom };
  }
  return status === "ready" ? null : { start: null, end: null, waitingFrom };
}

export interface Placement {
  /** Percent of the window. `null` when the start is unknown. */
  readonly start: number | null;
  readonly clipped: boolean;
  readonly end: number;
  readonly open: boolean;
  readonly waiting: number | null;
}

export function placeSpan(span: RunSpan, windowStart: number, windowEnd: number) {
  const end = Math.min(span.end ?? windowEnd, windowEnd);
  if (end < windowStart) return null;
  const pct = (ms: number) =>
    ((Math.min(Math.max(ms, windowStart), windowEnd) - windowStart) / (windowEnd - windowStart)) *
    100;
  return {
    start: span.start === null ? null : pct(Math.min(span.start, end)),
    clipped: span.start !== null && span.start < windowStart,
    end: pct(end),
    open: span.end === null,
    waiting: span.waitingFrom === null ? null : pct(span.waitingFrom),
  } satisfies Placement;
}
