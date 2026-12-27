import { beforeEach, describe, expect, it, vi } from 'vitest';

import { memorySupabase } from '@/test/memory-supabase';

type Row = Record<string, unknown>;

let contacts: Row[];
let db: ReturnType<typeof memorySupabase>;
const storage = vi.hoisted(() => ({
  render: vi.fn(),
  store: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requireWriteRole: async () => ({
    supabase: db,
    accountId: 'acc',
    userId: 'user-1',
  }),
  toErrorResponse: (err: unknown) =>
    Response.json({ error: String(err) }, { status: 500 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));
vi.mock('@/lib/contacts/photo-storage', () => ({
  renderContactPhoto: storage.render,
  storeContactPhoto: storage.store,
  removeContactPhotos: storage.remove,
}));

import { CONTACT_PHOTO_MAX_BYTES } from '@/lib/contacts/photo-ref';
import { DELETE, POST } from './route';

const params = (id = 'c1') => ({ params: Promise.resolve({ id }) });
const upload = (body: BodyInit = 'photo', query = '') =>
  new Request(`http://localhost/api/contacts/c1/photo${query}`, {
    method: 'POST',
    body,
  });
const photoOf = (id: string) => contacts.find((c) => c.id === id)?.avatar_url;

beforeEach(() => {
  vi.clearAllMocks();
  contacts = [
    { id: 'c1', account_id: 'acc', is_merged: false, avatar_url: null },
    { id: 'other', account_id: 'acc-2', is_merged: false, avatar_url: null },
    { id: 'gone', account_id: 'acc', is_merged: true, avatar_url: null },
  ];
  db = memorySupabase({ contacts });
  storage.render.mockResolvedValue(Buffer.from('small'));
  storage.store.mockResolvedValue('contact-photos/acc/new.jpg');
});

describe('[CTM-027] POST /api/contacts/[id]/photo', () => {
  it('saves the resized photo on the contact', async () => {
    const res = await POST(upload(), params());
    expect(await res.json()).toEqual({
      data: { avatar_url: 'contact-photos/acc/new.jpg' },
    });
    expect(photoOf('c1')).toBe('contact-photos/acc/new.jpg');
    expect(storage.store).toHaveBeenCalledWith(
      'acc',
      'c1',
      Buffer.from('small')
    );
  });

  it('removes the photo it replaces', async () => {
    contacts[0].avatar_url = 'contact-photos/acc/old.jpg';
    await POST(upload(), params());
    expect(storage.remove).toHaveBeenCalledExactlyOnceWith('acc', [
      'contact-photos/acc/old.jpg',
    ]);
  });

  it('leaves a chosen photo alone when the phone book import sends one', async () => {
    contacts[0].avatar_url = 'contact-photos/acc/old.jpg';
    const res = await POST(upload('photo', '?keepExisting=1'), params());
    expect(res.status).toBe(200);
    expect(photoOf('c1')).toBe('contact-photos/acc/old.jpg');
    expect(storage.store).not.toHaveBeenCalled();
  });

  it('drops its own file when another save got there first', async () => {
    storage.store.mockImplementation(async () => {
      contacts[0].avatar_url = 'contact-photos/acc/theirs.jpg';
      return 'contact-photos/acc/new.jpg';
    });
    const res = await POST(upload(), params());
    expect(res.status).toBe(409);
    expect(photoOf('c1')).toBe('contact-photos/acc/theirs.jpg');
    expect(storage.remove).toHaveBeenCalledExactlyOnceWith('acc', [
      'contact-photos/acc/new.jpg',
    ]);
  });

  it('refuses an empty, oversized or unreadable file', async () => {
    expect((await POST(upload(''), params())).status).toBe(400);
    expect(
      (
        await POST(
          upload(new Uint8Array(CONTACT_PHOTO_MAX_BYTES + 1)),
          params()
        )
      ).status
    ).toBe(413);
    storage.render.mockResolvedValue(null);
    expect((await POST(upload(), params())).status).toBe(415);
    expect(storage.store).not.toHaveBeenCalled();
  });

  it("does not reach another account's contact or a merged one", async () => {
    expect((await POST(upload(), params('other'))).status).toBe(404);
    expect((await POST(upload(), params('gone'))).status).toBe(404);
    expect(storage.store).not.toHaveBeenCalled();
  });
});

describe('[CTM-027] DELETE /api/contacts/[id]/photo', () => {
  it('clears the photo and removes the file', async () => {
    contacts[0].avatar_url = 'contact-photos/acc/old.jpg';
    const res = await DELETE(upload(), params());
    expect(await res.json()).toEqual({ data: { avatar_url: null } });
    expect(photoOf('c1')).toBeNull();
    expect(storage.remove).toHaveBeenCalledExactlyOnceWith('acc', [
      'contact-photos/acc/old.jpg',
    ]);
  });
});
