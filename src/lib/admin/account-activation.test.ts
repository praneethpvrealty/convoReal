import { describe, expect, it } from 'vitest';

import {
  activationStep,
  rankActivation,
  whatsappLink,
  type AccountActivationRow,
} from './account-activation';

const now = new Date('2026-12-13T00:00:00Z');

const row = (
  over: Partial<AccountActivationRow> = {}
): AccountActivationRow => ({
  accountId: 'a',
  accountName: 'A',
  createdAt: '2026-12-01T00:00:00Z',
  ownerName: null,
  ownerEmail: null,
  ownerPhone: null,
  members: 1,
  whatsappConnected: true,
  properties: 3,
  contacts: 5,
  lastActiveAt: '2026-12-12T00:00:00Z',
  ...over,
});

describe('[ORG-004] account activation', () => {
  it('names the first missing step in order', () => {
    expect(activationStep(row({ properties: 0, contacts: 0 }), now)).toBe(
      'add_listing'
    );
    expect(
      activationStep(row({ contacts: 0, whatsappConnected: false }), now)
    ).toBe('add_contacts');
    expect(activationStep(row({ whatsappConnected: false }), now)).toBe(
      'connect_whatsapp'
    );
  });

  it('counts 14 idle days or no sign-in ever as inactive', () => {
    expect(
      activationStep(row({ lastActiveAt: '2026-11-29T00:00:00Z' }), now)
    ).toBe('come_back');
    expect(
      activationStep(row({ lastActiveAt: '2026-11-30T00:00:00Z' }), now)
    ).toBe('active');
    expect(activationStep(row({ lastActiveAt: null }), now)).toBe('come_back');
  });

  it('puts stalled workspaces first, newest sign-up first', () => {
    const ranked = rankActivation(
      [
        row({ accountId: 'active-new', createdAt: '2026-12-10T00:00:00Z' }),
        row({
          accountId: 'stalled-old',
          properties: 0,
          createdAt: '2026-06-01T00:00:00Z',
        }),
        row({
          accountId: 'stalled-new',
          contacts: 0,
          createdAt: '2026-12-12T00:00:00Z',
        }),
      ],
      now
    );
    expect(ranked.map((r) => r.accountId)).toEqual([
      'stalled-new',
      'stalled-old',
      'active-new',
    ]);
    expect(ranked[2].daysSinceActive).toBe(1);
  });

  it('offers a WhatsApp link only for a usable phone', () => {
    expect(whatsappLink('+91 98450 12345')).toBe('https://wa.me/919845012345');
    expect(whatsappLink('12345')).toBe(null);
    expect(whatsappLink(null)).toBe(null);
  });
});
