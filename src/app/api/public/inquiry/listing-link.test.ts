import { beforeEach, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let db: ReturnType<typeof memorySupabase>;
const fileInquiry = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: vi.fn(),
}));
vi.mock('@/lib/showcase/referred-enquiries', () => ({
  resolveSessionReferrer: async () => null,
  isExistingLead: vi.fn(),
  openReferredEnquiry: vi.fn(),
}));
vi.mock('@/lib/showcase/file-inquiry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/showcase/file-inquiry')>()),
  fileShowcaseInquiry: fileInquiry,
}));

import { POST } from './route';

beforeEach(() => {
  fileInquiry.mockReset().mockResolvedValue({ contactId: 'c', gateLead: null });
  db = memorySupabase({
    accounts: [{ id: ACCOUNT, owner_user_id: 'owner', status: 'active' }],
    properties: [
      { id: 'own', account_id: ACCOUNT, user_id: 'agent' },
      { id: 'foreign', account_id: 'other', user_id: 'outsider' },
    ],
  });
});

it.each([
  ['own', 'own', 'agent'],
  ['foreign', null, 'owner'],
])(
  '[CPL-059] an enquiry naming the %s listing links %s for %s',
  async (propertyId, linked, agent) => {
    const response = await POST(
      new Request('http://localhost/api/public/inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId: ACCOUNT,
          phone: '+919000000001',
          propertyId,
          propertyTitle: 'Sample Villa',
        }),
      })
    );
    expect(response.status).toBe(200);
    expect(fileInquiry).toHaveBeenCalledExactlyOnceWith(
      db,
      expect.objectContaining({
        propertyId: linked,
        propertyTitle: 'Sample Villa',
        targetAgentUserId: agent,
      })
    );
  }
);
