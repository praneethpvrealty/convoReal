import { describe, expect, it } from 'vitest';

import { deviceContactRows, filterDeviceContacts } from './device-contacts';

describe('[CTM-024] phone-book rows offered for import', () => {
  const rows = deviceContactRows([
    {
      id: 'b',
      name: 'Vijay Kumar',
      phoneNumbers: [{ number: '+91 99948 55028' }],
    },
    { id: 'a', name: 'Adithi', phoneNumbers: [{ number: '080732 27490' }] },
    { id: 'dup', name: 'Adithi 2', phoneNumbers: [{ number: '08073227490' }] },
    { id: 'short', name: 'Helpline', phoneNumbers: [{ number: '1800' }] },
    { id: 'none', name: 'No number' },
    { phoneNumbers: [{ number: '9900277111' }] },
  ]);

  it('keeps one row per dialable number, sorted by name', () => {
    expect(rows).toEqual([
      { key: '9900277111', name: '', phone: '9900277111' },
      { key: 'a', name: 'Adithi', phone: '08073227490' },
      { key: 'b', name: 'Vijay Kumar', phone: '+919994855028' },
    ]);
  });

  it('filters by name or number', () => {
    expect(filterDeviceContacts(rows, ' vij ').map((r) => r.key)).toEqual([
      'b',
    ]);
    expect(filterDeviceContacts(rows, '0807').map((r) => r.key)).toEqual(['a']);
    expect(filterDeviceContacts(rows, '')).toBe(rows);
  });
});
