import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(
    resolve(__dirname, '../../../supabase/migrations', name),
    'utf8'
  );
const migration = read('20261230141715_pulse_enquiry_archive.sql');
const fn = (name: string) => {
  const start = migration.indexOf(`FUNCTION public.${name}(`);
  return migration.slice(start, migration.indexOf('$$;', start));
};

describe('[PLS-023] archived enquiries leave the active list and can come back', () => {
  it('lists a row as archived only while nothing newer has happened on it', () => {
    expect(fn('pulse_enquiry_feed')).toMatch(
      /p_archived = EXISTS \([\s\S]*a\.account_id = p_account_id[\s\S]*a\.activity_at >= r\.activity_at/
    );
    expect(fn('pulse_enquiry_rows')).toContain(
      'GREATEST(COALESCE(n.sent_at, n.created_at), n.responded_at)'
    );
  });

  it('refuses a read-only member and anyone outside the account', () => {
    for (const name of [
      'set_pulse_enquiry_archived',
      'archive_old_pulse_enquiries',
    ])
      expect(fn(name)).toContain(
        "IF is_account_writer(p_account_id, 'agent') IS NOT TRUE THEN"
      );
    expect(fn('pulse_enquiry_feed')).toContain(
      'WHERE is_account_member(p_account_id)'
    );
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.pulse_enquiry_rows(UUID) FROM PUBLIC, anon, authenticated;'
    );
    expect(migration).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL)\b/);
    expect(migration).not.toMatch(/TO anon/);
  });

  it('keeps a request awaiting approval out of the bulk archive', () => {
    expect(fn('archive_old_pulse_enquiries')).toMatch(
      /AND NOT \(\s+r\.kind IN \('location_request', 'document_request'\)\s+AND COALESCE\(r\.detail->>'status', ''\) = 'pending'/
    );
  });

  it('withholds a contact exactly as pulse_enquiries does', () => {
    const join = (sql: string) =>
      sql
        .slice(
          sql.indexOf('LEFT JOIN contacts c'),
          sql.indexOf('LEFT JOIN properties p')
        )
        .replace(/\s+/g, ' ');
    expect(join(migration)).toBe(
      join(read('20261222122200_pulse_gate_leads.sql'))
    );
    expect(migration).toMatch(
      /'requester_phone',\s+CASE WHEN r\.via_contact_id IS NULL AND r\.via_share_id IS NULL/
    );
  });

  it('is offered on web and mobile, only to members who can make changes', () => {
    const web = readFileSync(
      'src/components/pulse/enquiries-panel.tsx',
      'utf8'
    );
    const mobile = readFileSync('mobile/app/(app)/pulse.tsx', 'utf8');
    expect(web).toContain("useCan('make-changes')");
    expect(mobile).toContain('!s.profile?.is_read_only');
    for (const source of [web, mobile]) {
      expect(source).toContain('setPulseEnquiryArchived(');
      expect(source).toContain('archiveOldPulseEnquiries(');
      expect(source).toContain('pulseEnquiryArchiveOldPrompt(');
    }
  });
});
