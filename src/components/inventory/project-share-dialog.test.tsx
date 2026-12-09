import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ accountId: 'acc-1' }) }));
vi.mock('@/hooks/useCan', () => ({ useCan: () => true }));
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }));

import { postProjectShare } from './project-share-dialog';

describe('[PRP-083] posting a project share from web', () => {
  it('posts one contact and channel to the project share route', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ data: { sent: true, delivery: 'template' } })
    );
    expect(
      await postProjectShare('proj-1', 'contact-9', 'business', fetcher)
    ).toEqual({ sent: true, delivery: 'template' });
    expect(fetcher).toHaveBeenCalledWith(
      '/api/inventory/projects/proj-1/share',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ contact_id: 'contact-9', channel: 'business' }),
      })
    );
  });

  it('reports the server reason, and a lost connection, as not sent', async () => {
    expect(
      await postProjectShare(
        'proj-1',
        'contact-9',
        'business',
        vi.fn(async () =>
          Response.json({ error: 'Read-only' }, { status: 403 })
        )
      )
    ).toEqual({ sent: false, error: 'Read-only' });
    expect(
      await postProjectShare(
        'proj-1',
        'contact-9',
        'personal',
        vi.fn(async () => {
          throw new Error('offline');
        })
      )
    ).toEqual({ sent: false, error: 'Could not reach the server.' });
  });

  it('sends confirm only on the second personal call', async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ data: { sent: true, delivery: 'personal' } })
    );
    await postProjectShare('proj-1', 'contact-9', 'personal', fetcher);
    await postProjectShare('proj-1', 'contact-9', 'personal', fetcher, true);
    const bodies = fetcher.mock.calls.map((call) =>
      JSON.parse(String((call as unknown as [string, RequestInit])[1].body))
    );
    expect(bodies).toEqual([
      { contact_id: 'contact-9', channel: 'personal' },
      { contact_id: 'contact-9', channel: 'personal', confirm: true },
    ]);
  });
});
