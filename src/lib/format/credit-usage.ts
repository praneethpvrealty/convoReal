import { featureLabel, UNNAMED_FEATURE } from './ledger-label';

export type CreditUsageRange = 'month' | '30d' | '3m';

export interface CreditUsageFeature {
  feature: string;
  credits: number;
  percentage: number;
}

export interface CreditUsageSummary {
  range: string;
  totalSpent: number;
  features: CreditUsageFeature[];
}

export const CREDIT_USAGE_RANGES: { key: CreditUsageRange; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: '30d', label: 'Last 30 days' },
  { key: '3m', label: 'Last 3 months' },
];

export function creditUsageLabel(feature: string): string {
  if (feature === 'unknown') return UNNAMED_FEATURE;
  return featureLabel(feature) ?? UNNAMED_FEATURE;
}

export function summarizeCreditUsage(
  rows: { ai_feature: string | null; amount: number }[]
): Omit<CreditUsageSummary, 'range'> {
  const byFeature = new Map<string, number>();
  let totalSpent = 0;
  for (const row of rows) {
    const feature = row.ai_feature ?? 'unknown';
    const spent = Math.abs(row.amount);
    byFeature.set(feature, (byFeature.get(feature) ?? 0) + spent);
    totalSpent += spent;
  }

  const features = Array.from(byFeature.entries())
    .map(([feature, credits]) => ({
      feature,
      credits,
      percentage: totalSpent > 0 ? Math.round((credits / totalSpent) * 100) : 0,
    }))
    .sort((a, b) => b.credits - a.credits);

  return { totalSpent, features };
}
