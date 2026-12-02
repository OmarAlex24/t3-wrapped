/** Pure calculations for agent-operations metrics. */

export interface AutonomyCounts {
  fullAccess: number;
  auto: number;
  approvalRequired: number;
}

export const AUTONOMY_LABELS = ["Full YOLO", "Hands-Off", "Trust, But Verify", "Manual Pilot"] as const;
export type AutonomyLabel = (typeof AUTONOMY_LABELS)[number];

/** Classifies how often threads let the agent act without waiting for approval. */
export function autonomySummary(counts: AutonomyCounts): { label: AutonomyLabel; handsOffPct: number } {
  const total = counts.fullAccess + counts.auto + counts.approvalRequired;
  if (total <= 0) return { label: "Manual Pilot", handsOffPct: 0 };
  const handsOff = (counts.fullAccess + counts.auto) / total;
  // Strictly under half a percent, so a card that says Full YOLO never prints "1% approvals" beside it.
  const label: AutonomyLabel =
    counts.approvalRequired / total < 0.005 && counts.fullAccess / total >= 0.5
      ? "Full YOLO"
      : handsOff >= 0.9
        ? "Hands-Off"
        : handsOff >= 0.5
          ? "Trust, But Verify"
          : "Manual Pilot";
  return { label, handsOffPct: Math.round(handsOff * 100) };
}

/**
 * Wall seconds charged to one run. Broken or unfinished runs still cost one second; no single
 * forgotten run may contribute more than an hour.
 */
export function clampRunDurationSeconds(requestedSeconds: number, completedSeconds: number | null): number {
  if (!Number.isFinite(requestedSeconds) || completedSeconds === null || !Number.isFinite(completedSeconds)) return 1;
  const duration = completedSeconds - requestedSeconds;
  if (!Number.isFinite(duration) || duration <= 0) return 1;
  return Math.min(3600, Math.max(1, duration));
}

export interface RunInterval {
  startSeconds: number;
  durationSeconds: number;
}

/**
 * Sweep-line maximum of half-open intervals `[start, start + duration)`. Ends are processed
 * before starts at equal timestamps, so back-to-back runs do not overlap. O(n log n).
 */
export function peakParallelAgents(intervals: readonly RunInterval[]): number {
  const events: { time: number; delta: number }[] = [];
  for (const interval of intervals) {
    if (!Number.isFinite(interval.startSeconds) || !Number.isFinite(interval.durationSeconds) || interval.durationSeconds <= 0) {
      continue;
    }
    events.push({ time: interval.startSeconds, delta: 1 });
    events.push({ time: interval.startSeconds + interval.durationSeconds, delta: -1 });
  }
  // Ends (-1) before starts (+1) at the same instant.
  events.sort((a, b) => a.time - b.time || a.delta - b.delta);
  let active = 0;
  let peak = 0;
  for (const event of events) {
    active += event.delta;
    if (active > peak) peak = active;
  }
  return peak;
}
