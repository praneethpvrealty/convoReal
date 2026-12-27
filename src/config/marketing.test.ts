import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAN_CONFIG, PLAN_ORDER } from '@/lib/billing/plan-config';
import { answerFromSiteData, buildSiteContext } from '@/lib/marketing/site-qa';
import { REAL_ESTATE_CONFIG } from './marketing';

const source = (path: string) =>
  readFileSync(join(process.cwd(), path), 'utf8');

describe('[PUB-009] the landing page sells the plans that exist', () => {
  it('lists every plan at its monthly price', () => {
    expect(REAL_ESTATE_CONFIG.pricing.map((p) => [p.name, p.price])).toEqual(
      PLAN_ORDER.map((id) => [
        PLAN_CONFIG[id].name,
        `₹${PLAN_CONFIG[id].monthlyPrice.toLocaleString('en-IN')}`,
      ])
    );
  });

  it('names no other plan in its answers', () => {
    const answers = REAL_ESTATE_CONFIG.faqs.map((f) => f.a).join(' ');
    expect(answers).not.toMatch(/\b(Grow|Enterprise)\b[^.]*\bplans?\b/);
  });

  it('offers no free trial', () => {
    for (const path of [
      'src/components/landing/marketing-landing.tsx',
      'src/components/landing/public-page-shell.tsx',
      'src/config/marketing.ts',
    ]) {
      expect(source(path), path).not.toMatch(/free trial/i);
    }
  });

  it('says GST comes on top, on the cards and from the bot', () => {
    expect(source('src/components/landing/marketing-landing.tsx')).toContain(
      '+ 18% GST'
    );
    expect(answerFromSiteData('how much does it cost?').answer).toContain(
      '18% GST'
    );
    expect(buildSiteContext()).toContain('18% GST');
  });
});
