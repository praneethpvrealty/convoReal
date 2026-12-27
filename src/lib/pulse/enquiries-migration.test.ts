import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GATE_INQUIRY_SOURCES } from '@/lib/showcase/visitor-capture';
import { PULSE_ENQUIRY_KINDS } from './enquiries';

const migration = readFileSync(
  resolve(
    __dirname,
    '../../../supabase/migrations/20261222122200_pulse_gate_leads.sql'
  ),
  'utf8'
);

describe('[PLS-009] pulse_enquiries feeds every kind the panel lists, behind the member guard', () => {
  it('unions every kind the shared module knows and nothing it does not', () => {
    for (const kind of PULSE_ENQUIRY_KINDS) {
      expect(migration).toContain(`'${kind}'`);
    }
    const kindsInSql = [
      ...migration.matchAll(
        /SELECT 'enquiry'::TEXT AS kind, count|^\s+SELECT '([a-z_]+)', count/gm
      ),
    ];
    expect(kindsInSql.length).toBeGreaterThanOrEqual(
      PULSE_ENQUIRY_KINDS.length - 1
    );
  });

  it('guards both functions with is_account_member and grants them to signed-in members only', () => {
    expect(
      (migration.match(/is_account_member\(p_account_id\)/g) ?? []).length
    ).toBe(2);
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.pulse_enquiries\([^)]*\) TO authenticated/
    );
    expect(migration).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.pulse_enquiry_counts\([^)]*\) TO authenticated/
    );
    expect(migration).not.toMatch(/TO anon/);
  });

  it('contains no DROP and builds event detail from known keys only, never raw beacon metadata', () => {
    expect(migration).not.toMatch(/\bDROP\b/);
    expect(migration).not.toContain('e.metadata ||');
    expect(migration).toContain("'action', e.metadata->>'action'");
    expect(migration).toContain("'session_key', left(e.session_key, 8)");
  });

  it('counts and lists only exact-location requests, never teaser-page unlocks', () => {
    expect(
      (migration.match(/COALESCE\(r\.scope, 'location'\) = 'location'/g) ?? [])
        .length
    ).toBe(2);
  });

  it('withholds the name and number of a co-broker\u2019s client and flags the row', () => {
    const branch = migration.slice(
      migration.indexOf("'location_request',"),
      migration.indexOf("'document_request',")
    );
    expect(branch).toMatch(
      /'requester_name',\s+CASE WHEN r\.via_contact_id IS NULL AND r\.via_share_id IS NULL\s+THEN r\.requester_name END/
    );
    expect(branch).toMatch(
      /'requester_phone',\s+CASE WHEN r\.via_contact_id IS NULL AND r\.via_share_id IS NULL\s+THEN r\.requester_phone END/
    );
    expect(branch).toMatch(
      /'identity_protected',\s+r\.via_contact_id IS NOT NULL OR r\.via_share_id IS NOT NULL/
    );
  });

  it('filters by kind inside the function so a kind tile pages its own rows', () => {
    expect(migration).toContain('p_kind TEXT DEFAULT NULL');
    expect(migration).toContain('AND (p_kind IS NULL OR r.kind = p_kind)');
  });

  it('pages newest first by (occurred_at, id) and caps a page at 100 rows', () => {
    expect(migration).toContain('ORDER BY r.occurred_at DESC, r.id DESC');
    expect(migration).toContain('p_before_id UUID DEFAULT NULL');
    expect(migration).toContain(
      '(r.occurred_at, r.id) < (p_before, p_before_id)'
    );
    expect(migration).toContain('LIMIT LEAST(GREATEST(p_limit, 1), 100)');
  });

  it('shows a contact\u2019s identity only to a caller contacts_select would let see it', () => {
    const join = migration.slice(
      migration.indexOf('LEFT JOIN contacts c'),
      migration.indexOf('LEFT JOIN properties p')
    );
    expect(join).toContain(
      "profile.org_role IN ('org_manager', 'org_coordinator')"
    );
    expect(join).toContain('c.assigned_agent_id = (SELECT auth.uid())');
    expect(join).toContain('c.assigned_team_id = (');
    expect(join).toContain("profile.org_role IN ('org_manager', 'org_leader')");
    expect(migration).toContain('c.id AS contact_id');
  });
});

describe('[PLS-013] pulse_enquiries reports gate leads apart from enquiries', () => {
  it('lists and counts a row sourced from the gate or its Share dialog as gate_lead, and never as an enquiry too', () => {
    expect(migration).toMatch(
      /WHEN i\.inquiry_source IN \('Showcase gate', 'Showcase share'\)\s+THEN 'gate_lead'\s+ELSE 'enquiry'/
    );
    expect(migration).toContain(
      "AND COALESCE(i.inquiry_source, '') NOT IN ('Showcase gate', 'Showcase share')"
    );
    expect(migration).toMatch(
      /SELECT 'gate_lead', count\(\*\)\s+FROM contact_property_inquiries i\s+WHERE i\.account_id = p_account_id/
    );
    for (const source of Object.values(GATE_INQUIRY_SOURCES))
      expect(migration).toContain(`'${source}'`);
  });
});
