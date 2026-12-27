/** Estimate from past durations of the same provider and mode. Undefined until there is history. */
export function estimate(durations: number[], elapsed: number): { progress: number; remainingMs: number } | undefined {
  if (!durations.length) return undefined;
  const sorted = [...durations].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  return { progress: Math.min(0.95, elapsed / median), remainingMs: Math.max(0, median - elapsed) };
}

export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
