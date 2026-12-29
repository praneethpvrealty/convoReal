import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ledgerLabel } from './ledger-label';
import { creditUsageLabel, summarizeCreditUsage } from './credit-usage';

const source = (path: string) =>
  readFileSync(join(process.cwd(), path), 'utf8');

describe('[CRD-010] AI credit usage', () => {
  it('totals charges per feature, largest first', () => {
    expect(
      summarizeCreditUsage([
        { ai_feature: 'contact_parse', amount: -5 },
        { ai_feature: 'image_enhance', amount: -25 },
        { ai_feature: 'contact_parse', amount: -5 },
        { ai_feature: null, amount: -5 },
      ])
    ).toEqual({
      totalSpent: 40,
      features: [
        { feature: 'image_enhance', credits: 25, percentage: 63 },
        { feature: 'contact_parse', credits: 10, percentage: 25 },
        { feature: 'unknown', credits: 5, percentage: 13 },
      ],
    });
    expect(summarizeCreditUsage([])).toEqual({ totalSpent: 0, features: [] });
  });

  it('names features as the history does', () => {
    expect(creditUsageLabel('image_enhance')).toBe('Photo enhancement');
    expect(creditUsageLabel('unknown')).toBe(
      ledgerLabel({ type: 'ai_burn', ai_feature: null })
    );
  });

  it('is shown on web and mobile, and both mobile balances open it', () => {
    for (const path of [
      'src/components/settings/credit-feature-chart.tsx',
      'mobile/app/(app)/credits.tsx',
    ]) {
      expect(source(path)).toContain('/api/billing/credits/summary?range=');
      expect(source(path)).toContain('CREDIT_USAGE_RANGES.map');
      expect(source(path)).toContain('creditUsageLabel(row.feature)');
      expect(source(path)).toContain('usage.isError');
    }
    for (const path of [
      'mobile/app/(app)/(tabs)/index.tsx',
      'mobile/app/(app)/(tabs)/more.tsx',
    ]) {
      expect(source(path)).toContain("router.push('/(app)/credits')");
    }
  });
});
