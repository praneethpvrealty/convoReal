import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SendList } from '@/lib/broadcasts/send-list';

const requireRole = vi.fn();
const listAudienceOnServer = vi.fn();

vi.mock('@/lib/auth/account', () => ({
  requireRole: (role: string) => requireRole(role),
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 403 }
    ),
}));

vi.mock('@/lib/broadcasts/sender', () => ({
  listAudienceOnServer: (...args: unknown[]) => listAudienceOnServer(...args),
}));

const { POST } = await import('./route');

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/broadcasts/audience-list', {
      method: 'POST',
      body: JSON.stringify(body),
    }) as never
  );
}

const list: SendList = {
  people: [
    {
      id: 'c1',
      name: 'Asha',
      name_tag: null,
      phone: '+919876543210',
      skip: null,
    },
  ],
  leftOut: 0,
};

beforeEach(() => {
  requireRole.mockReset().mockResolvedValue({
    supabase: { marker: 'caller' },
    accountId: 'acc-1',
    userId: 'user-1',
  });
  listAudienceOnServer.mockReset().mockResolvedValue(list);
});

describe('POST /api/broadcasts/audience-list', () => {
  it('[BRC-004] lists the caller’s own audience with the filters in force', async () => {
    const res = await post({
      audience: {
        type: 'contacts',
        contactIds: ['c1'],
        excludeTagIds: ['t1'],
      },
      optedInOnly: true,
      skipLimited: true,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: list });
    expect(requireRole).toHaveBeenCalledWith('agent');
    expect(listAudienceOnServer).toHaveBeenCalledWith(
      { marker: 'caller' },
      'acc-1',
      { type: 'contacts', contactIds: ['c1'], excludeTagIds: ['t1'] },
      { optedInOnly: true, skipLimited: true }
    );
  });

  it('[BRC-004] refuses a caller who cannot send before reading anyone', async () => {
    requireRole.mockRejectedValue(new Error('Insufficient role'));
    const res = await post({ audience: { type: 'all' } });
    expect(res.status).toBe(403);
    expect(listAudienceOnServer).not.toHaveBeenCalled();
  });

  it('[BRC-004] says when an audience is too long to edit by name', async () => {
    listAudienceOnServer.mockResolvedValue(null);
    const res = await post({ audience: { type: 'all' } });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe('SEND_LIST_TOO_LONG');
    expect(body.error).toContain('1,000');
  });

  it('refuses a missing audience and a pasted list', async () => {
    expect((await post({})).status).toBe(400);
    expect(
      (
        await post({
          audience: { type: 'csv', csvContacts: [{ phone: '+919876543210' }] },
        })
      ).status
    ).toBe(400);
    expect(listAudienceOnServer).not.toHaveBeenCalled();
  });
});
