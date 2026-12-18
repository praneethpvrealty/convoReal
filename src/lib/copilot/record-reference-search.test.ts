import { describe, expect, it } from 'vitest';
import { contactNameFilter } from './record-reference-search';

describe('contact name lookup [CPL-014]', () => {
  it('[CPL-014] searches word starts of the spoken name, not the new value or short fragments', () => {
    expect(contactNameFilter("Change Ramesh Kumar's email to r@x.in")).toBe(
      [
        'name.ilike.rame%',
        'name.ilike."% rame%"',
        'second_name.ilike.rame%',
        'name.ilike.kuma%',
        'name.ilike."% kuma%"',
        'second_name.ilike.kuma%',
      ].join(',')
    );
  });

  it('[CPL-014] builds no filter from a message with no name words', () => {
    expect(contactNameFilter('Change the email to r@x.in')).toBeNull();
  });
});
