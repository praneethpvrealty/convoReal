export const FUNNEL_WINDOWS = ['7', '30', '90', 'all'] as const;
export type FunnelWindow = (typeof FUNNEL_WINDOWS)[number];

export interface FunnelSourceRow {
  source: string;
  medium: string | null;
  campaign: string | null;
  landed: number;
  submitted: number;
  failed: number;
  succeeded: number;
}

export interface FunnelAttempt {
  id: string;
  stage: 'submitted' | 'failed' | 'succeeded';
  gate: string;
  email: string | null;
  errorMessage: string | null;
  source: string;
  createdAt: string;
}

export interface FunnelTotals {
  landed: number;
  submitted: number;
  failed: number;
  succeeded: number;
  sources: number;
}

export const FUNNEL_SOURCE_LIMIT = 200;

export function parseFunnelWindow(value: string | null): FunnelWindow {
  return FUNNEL_WINDOWS.includes(value as FunnelWindow)
    ? (value as FunnelWindow)
    : '30';
}

export function funnelSince(window: FunnelWindow, now: Date): string | null {
  if (window === 'all') return null;
  return new Date(now.getTime() - Number(window) * 86_400_000).toISOString();
}

export function conversionPercent(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 100);
}

export function rankSources(rows: FunnelSourceRow[]): FunnelSourceRow[] {
  return [...rows].sort(
    (a, b) =>
      b.succeeded - a.succeeded ||
      b.landed - a.landed ||
      a.source.localeCompare(b.source)
  );
}

export function attemptSource(row: {
  utm_source: string | null;
  source_host: string | null;
}): string {
  return row.utm_source || row.source_host || 'direct';
}

export interface RawAttempt {
  id: string;
  session_key: string;
  stage: FunnelAttempt['stage'];
  created_at: string;
}

export function collapseAttempts<T extends RawAttempt>(rows: T[]): T[] {
  const latestOutcome = new Map<string, number>();
  for (const row of rows) {
    if (row.stage === 'submitted') continue;
    const at = Date.parse(row.created_at);
    if (at > (latestOutcome.get(row.session_key) ?? -Infinity)) {
      latestOutcome.set(row.session_key, at);
    }
  }
  return rows.filter(
    (row) =>
      row.stage !== 'submitted' ||
      (latestOutcome.get(row.session_key) ?? -Infinity) <
        Date.parse(row.created_at)
  );
}
