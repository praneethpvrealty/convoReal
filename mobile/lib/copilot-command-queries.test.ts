import { describe, expect, it } from 'vitest';
import { commandQueryKeys } from './copilot-command-queries';

describe('what a saved Helper change refreshes', () => {
  it('[CPL-058] refreshes the calendar lists, and the record lists for a record change', () => {
    expect(commandQueryKeys('create_event')).toEqual([
      'appointments',
      'todos',
      'overview',
      'focus',
      'contact-appointments',
      'home-widget',
    ]);
    expect(commandQueryKeys('create_contact').slice(0, 3)).toEqual([
      'contacts',
      'contact',
      'contact-counts',
    ]);
    expect(commandQueryKeys('update_property').slice(0, 3)).toEqual([
      'properties',
      'property',
      'property-edit',
    ]);
  });
});
