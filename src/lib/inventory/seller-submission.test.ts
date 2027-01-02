import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  notify: vi.fn(),
  rows: {} as Record<string, unknown>,
  updates: [] as { values: unknown; filters: unknown[] }[],
}));

vi.mock('@/lib/notifications/create', () => ({
  createNotification: mocks.notify,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const filters: unknown[] = [];
      const chain = {
        select: () => chain,
        update: (values: unknown) => {
          mocks.updates.push({ values, filters });
          return chain;
        },
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        maybeSingle: async () => ({ data: mocks.rows[table], error: null }),
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
      };
      return chain;
    },
  }),
}));

import { recordSellerSubmission } from './seller-submission';

const property = {
  id: 'p-1',
  property_code: 'PROP-900',
  title: 'Plot for sale in HSR Layout',
  price: 15000000,
  location: 'HSR Layout',
  listing_type: 'Sale',
};

const submit = (overrides = {}) =>
  recordSellerSubmission({
    accountId: 'acc-1',
    contactId: 'c-1',
    sellerName: 'Ramesh',
    property: { ...property, ...overrides },
  });

describe('[INB-078] a submitted property reaches the team', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.updates.length = 0;
    mocks.rows.contacts = {
      name: '~r',
      phone: '919800000001',
      classification: 'Others',
      assigned_agent_id: null,
    };
    mocks.rows.accounts = { owner_user_id: 'owner-1' };
  });

  it('saves the seller as an owner within the workspace and alerts the owner', async () => {
    await submit();
    expect(mocks.updates).toHaveLength(1);
    expect(mocks.updates[0].values).toMatchObject({
      classification: 'Owner',
      name: 'Ramesh',
    });
    expect(mocks.updates[0].filters).toEqual([
      ['id', 'c-1'],
      ['account_id', 'acc-1'],
    ]);
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-1',
        userId: 'owner-1',
        eventKey: 'seller_listing_submitted',
        title: 'Ramesh submitted a property',
        entityType: 'property',
        entityId: 'p-1',
        link: '/inventory?propertyId=PROP-900',
        quietAudience: 'agent',
      })
    );
    const { body } = mocks.notify.mock.calls[0][0];
    expect(body).toContain('₹1,50,00,000 · HSR Layout');
    expect(body).toContain('919800000001');
    expect(body).toContain('Pending Review');
  });

  it('alerts the agent the contact is assigned to', async () => {
    mocks.rows.contacts = {
      name: 'Asha',
      phone: '919800000001',
      classification: 'Agent',
      assigned_agent_id: 'agent-7',
    };
    await submit();
    expect(mocks.updates).toHaveLength(0);
    expect(mocks.notify.mock.calls[0][0]).toMatchObject({
      userId: 'agent-7',
      title: 'Asha submitted a property',
    });
  });

  it('never quotes a missing price as zero, and a rent by the month', async () => {
    await submit({ price: 0 });
    expect(mocks.notify.mock.calls[0][0].body).toContain('Price not given');
    await submit({ listing_type: 'Rent', rent_per_month: 45000 });
    expect(mocks.notify.mock.calls[1][0].body).toContain('₹45,000/month');
  });

  it('never fails the submission when the alert fails', async () => {
    mocks.notify.mockRejectedValueOnce(new Error('down'));
    await expect(submit()).resolves.toBeUndefined();
  });
});
