import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gateConversion, tallyGateFunnel } from './enquiries';

describe('[PLS-015] the showcase popup funnel', () => {
  it('reads each surface from the function and leaves a missing one at zero', () => {
    const funnel = tallyGateFunnel([
      {
        surface: 'viewing',
        shown: '40',
        started: 12,
        submitted: 5,
        abandoned: 7,
        untouched: 28,
      },
      { surface: 'elsewhere', shown: 9 },
    ]);
    expect(funnel.viewing).toEqual({
      shown: 40,
      started: 12,
      submitted: 5,
      abandoned: 7,
      untouched: 28,
    });
    expect(funnel.share.shown).toBe(0);
    expect(gateConversion(funnel.viewing)).toBe('13%');
    expect(gateConversion(funnel.share)).toBe('—');
  });

  it('counts each visitor once per step and only for a member of the account', () => {
    const sql = readFileSync(
      'supabase/migrations/20261223030000_showcase_gate_funnel.sql',
      'utf8'
    );
    expect(sql).toContain('UNIQUE (account_id, session_key, surface, step)');
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('AND is_account_member(p_account_id)');
    expect(sql).toContain('AND e.updated_at >= p_since');
    expect(sql).toContain(
      'count(*) FILTER (WHERE s.has_started AND NOT s.has_submitted)'
    );
  });
});
