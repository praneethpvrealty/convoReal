import { describe, expect, it } from 'vitest';
import {
  buildRecordCommandFields,
  formatRecordValue,
  pickRecordTarget,
  readRecordCommandPayload,
  screenRecordChanges,
} from './record-command-drafts';

const base = {
  entity: 'property',
  entity_id: '11111111-1111-4111-8111-111111111111',
  label: 'PROP-1018',
  write: { price: 17500000, roi: null },
  before: { price: 16500000, roi: null },
  before_updated_at: '2026-12-18T05:00:00+00:00',
  after_updated_at: null,
  transcript: 'Change PROP-1018 price to 1.75 crore',
};

describe('record command payloads', () => {
  it('[CPL-013] reads a stored update that writes only whitelisted fields', () => {
    expect(readRecordCommandPayload(base)).toMatchObject({
      entity: 'property',
      write: { price: 17500000, roi: null },
    });
  });

  it.each([
    ['account_id', 'account-2'],
    ['is_published', false],
    ['id', 'other'],
    ['owner_contact_id', 'someone'],
    ['assigned_agent_id', 'someone'],
  ])('[CPL-013] refuses a stored update that writes %s', (field, value) => {
    expect(
      readRecordCommandPayload({
        ...base,
        write: { ...base.write, [field]: value },
        before: { ...base.before, [field]: null },
      })
    ).toBeNull();
  });

  it('[CPL-013] refuses a contact payload that writes a listing field', () => {
    expect(
      readRecordCommandPayload({
        ...base,
        entity: 'contact',
        write: { price: 1 },
        before: { price: 2 },
      })
    ).toBeNull();
  });

  it('[CPL-013] refuses an undo state that restores fields the change did not write', () => {
    expect(
      readRecordCommandPayload({
        ...base,
        before: { ...base.before, title: 'Old title' },
      })
    ).toBeNull();
  });
});

describe('record command cards', () => {
  it('[CPL-013] needs exactly one named listing or contact', () => {
    expect(pickRecordTarget([]).kind).toBe('guidance');
    expect(
      pickRecordTarget([{ kind: 'event', id: 'e', label: 'Visit' }]).kind
    ).toBe('guidance');
    expect(
      pickRecordTarget([
        { kind: 'property', id: 'p', label: 'PROP-1' },
        { kind: 'property', id: 'q', label: 'PROP-2' },
      ]).kind
    ).toBe('guidance');
    expect(
      pickRecordTarget([{ kind: 'contact', id: 'c', label: 'Suresh' }])
    ).toEqual({ kind: 'target', entity: 'contact', id: 'c', label: 'Suresh' });
  });

  it('[CPL-013] keeps a known classification and drops an unknown one', () => {
    expect(
      screenRecordChanges('contact', { classification: 'buyer', notes: 'x' })
    ).toEqual({ classification: 'Buyer', notes: 'x' });
    expect(
      screenRecordChanges('contact', { classification: 'VIP', notes: 'x' })
    ).toEqual({ notes: 'x' });
  });

  it('[CPL-013] formats each row as before and after, hiding rows that look the same', () => {
    expect(
      buildRecordCommandFields(
        { price: 17500000, area_sqft: 1450, roi: null, rent_per_month: null },
        { price: 16500000, area_sqft: 1400, roi: null, rent_per_month: null }
      )
    ).toEqual([
      { label: 'Price', value: '₹1.75 Cr', previous: '₹1.65 Cr' },
      { label: 'Size', value: '1,450 sq ft', previous: '1,400 sq ft' },
    ]);
    expect(formatRecordValue('gst', 18)).toBe('18%');
    expect(formatRecordValue('notes', '')).toBe('Not set');
  });

  it('[CPL-013] never hides a change that only looks the same in short form', () => {
    expect(
      buildRecordCommandFields(
        {
          price: 17510000,
          notes: `${'a'.repeat(130)} new ending`,
        },
        {
          price: 17500000,
          notes: `${'a'.repeat(130)} old ending`,
        }
      )
    ).toEqual([
      { label: 'Price', value: '₹1,75,10,000', previous: '₹1,75,00,000' },
      {
        label: 'Notes',
        value: `${'a'.repeat(130)} new ending`,
        previous: `${'a'.repeat(130)} old ending`,
      },
    ]);
    const lease = (tenant: string) => [
      {
        floor: 'First floor',
        tenant_name: tenant,
        monthly_rent: 45000,
      },
    ];
    const [row] = buildRecordCommandFields(
      { floor_tenancies: lease('Ravi Traders') },
      { floor_tenancies: lease('Old Tenant') }
    );
    expect(row.label).toBe('Leases');
    expect(row.value).toContain('Ravi Traders');
    expect(row.previous).toContain('Old Tenant');
  });

  it('[CPL-013] marks a change no display form can tell apart instead of hiding it', () => {
    const lease = (lease_end: string) => [
      {
        floor: 'First floor',
        tenant_name: 'Ravi Traders',
        monthly_rent: 45000,
        lease_end,
      },
    ];
    const [dates] = buildRecordCommandFields(
      { floor_tenancies: lease('2027-03-31') },
      { floor_tenancies: lease('2026-03-31') }
    );
    expect(dates.value).toContain('2027-03-31');
    expect(dates.previous).toContain('2026-03-31');
    const [spacing] = buildRecordCommandFields(
      { notes: 'Wants  east facing' },
      { notes: 'Wants east facing' }
    );
    expect(spacing.label).toBe('Notes');
    expect(spacing.value).not.toBe(spacing.previous);
  });
});

describe('contact budget and areas on the card [CPL-015]', () => {
  it('[CPL-015] shows budget and areas before and after', () => {
    expect(
      buildRecordCommandFields(
        {
          max_budget: 20000000,
          areas_of_interest: ['HSR Layout', 'BTM Layout'],
          no_budget: false,
        },
        {
          max_budget: 15000000,
          areas_of_interest: ['HSR Layout'],
          no_budget: true,
        }
      )
    ).toEqual([
      { label: 'Budget up to', value: '₹2 Cr', previous: '₹1.5 Cr' },
      {
        label: 'Areas wanted',
        value: 'HSR Layout, BTM Layout',
        previous: 'HSR Layout',
      },
    ]);
  });

  it('[CPL-015] accepts a stored contact update that writes budget, areas and the no-budget flag', () => {
    expect(
      readRecordCommandPayload({
        ...base,
        entity: 'contact',
        write: { max_budget: 20000000, no_budget: false },
        before: { max_budget: null, no_budget: true },
      })
    ).not.toBeNull();
    expect(formatRecordValue('areas_of_interest', [])).toBe('None');
  });
});
