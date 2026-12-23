import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

const state = vi.hoisted(() => ({ admin: true }));

vi.mock('@/lib/auth/account', () => ({
  toErrorResponse: (err: unknown) =>
    Response.json(
      { error: String(err) },
      { status: (err as { status?: number }).status ?? 500 }
    ),
}));

vi.mock('@/lib/auth/platform-admin', () => ({
  requirePlatformAdmin: async () => {
    if (!state.admin)
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    return { userId: 'admin-1' };
  },
}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => memorySupabase(tables),
}));

import { GET, PATCH } from './route';

const url = 'http://localhost/api/admin/bot-thread-reviews';

beforeEach(() => {
  state.admin = true;
  tables = {
    bot_thread_reviews: [
      {
        id: 'r-fail',
        verdict: 'fail',
        reviewed_at: '2026-10-08T00:00:00Z',
        judged_at: '2026-10-08T00:00:00Z',
      },
      {
        id: 'r-pass',
        verdict: 'pass',
        reviewed_at: '2026-10-08T00:00:00Z',
        judged_at: '2026-10-08T00:00:00Z',
      },
      {
        id: 'r-unscored',
        verdict: 'unscored',
        reviewed_at: '2026-10-08T00:00:00Z',
        judged_at: '2026-10-08T00:00:00Z',
      },
      // A claim the judge has not answered yet.
      {
        id: 'r-pending',
        verdict: 'unscored',
        reviewed_at: '2026-10-08T00:00:00Z',
        judged_at: null,
      },
    ],
  };
});

describe('[CNV-006] /api/admin/bot-thread-reviews', () => {
  it('is for platform admins only', async () => {
    state.admin = false;
    expect((await GET(new Request(url))).status).toBe(403);
    expect(
      (
        await PATCH(
          new Request(url, { method: 'PATCH', body: JSON.stringify({}) })
        )
      ).status
    ).toBe(403);
  });

  it('lists the finished threads worth a look by default, and any verdict on request', async () => {
    const attention = (await (await GET(new Request(url))).json()) as {
      reviews: Row[];
    };
    expect(attention.reviews.map((r) => r.id).sort()).toEqual([
      'r-fail',
      'r-unscored',
    ]);
    const passed = (await (
      await GET(new Request(`${url}?verdict=pass`))
    ).json()) as { reviews: Row[] };
    expect(passed.reviews.map((r) => r.id)).toEqual(['r-pass']);
    const all = (await (
      await GET(new Request(`${url}?verdict=all`))
    ).json()) as {
      reviews: Row[];
    };
    expect(all.reviews).toHaveLength(3);
  });

  it('pages the queue by a reviewed_at plus id cursor, losing nothing inside one timestamp', async () => {
    const ids = [
      '00000000-0000-4000-8000-000000000001',
      '00000000-0000-4000-8000-000000000002',
      '00000000-0000-4000-8000-000000000003',
    ];
    tables.bot_thread_reviews = [1, 2, 3].map((n) => ({
      id: ids[n - 1],
      verdict: 'fail',
      reviewed_at: `2026-10-08T00:0${n}:00Z`,
      judged_at: `2026-10-08T00:0${n}:00Z`,
    }));
    const first = (await (
      await GET(new Request(`${url}?verdict=fail&limit=2`))
    ).json()) as { reviews: Row[]; nextCursor: string | null };
    expect(first.reviews.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    expect(first.nextCursor).toBe(`2026-10-08T00:02:00Z|${ids[1]}`);

    const second = (await (
      await GET(
        new Request(
          `${url}?verdict=fail&limit=2&before=${encodeURIComponent(first.nextCursor as string)}`
        )
      )
    ).json()) as { reviews: Row[]; nextCursor: string | null };
    expect(second.reviews.map((r) => r.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();

    // Three reviews finalised in the same millisecond still page through.
    for (const row of tables.bot_thread_reviews) {
      row.reviewed_at = '2026-10-08T00:00:00Z';
    }
    const tied = (await (
      await GET(new Request(`${url}?verdict=fail&limit=2`))
    ).json()) as { reviews: Row[]; nextCursor: string | null };
    expect(tied.reviews.map((r) => r.id)).toEqual([ids[2], ids[1]]);
    const tiedRest = (await (
      await GET(
        new Request(
          `${url}?verdict=fail&limit=2&before=${encodeURIComponent(tied.nextCursor as string)}`
        )
      )
    ).json()) as { reviews: Row[] };
    expect(tiedRest.reviews.map((r) => r.id)).toEqual([ids[0]]);
  });

  it('records the platform verdict on a thread and clears it again', async () => {
    const bad = await PATCH(
      new Request(url, {
        method: 'PATCH',
        body: JSON.stringify({
          id: 'r-fail',
          adminVerdict: 'bad',
          adminNote: 'repeats',
        }),
      })
    );
    expect(bad.status).toBe(200);
    expect(tables.bot_thread_reviews[0]).toMatchObject({
      admin_verdict: 'bad',
      admin_note: 'repeats',
    });
    expect(tables.bot_thread_reviews[0].admin_reviewed_at).toBeTruthy();

    const cleared = await PATCH(
      new Request(url, {
        method: 'PATCH',
        body: JSON.stringify({ id: 'r-fail', adminVerdict: null }),
      })
    );
    expect(cleared.status).toBe(200);
    expect(tables.bot_thread_reviews[0].admin_verdict).toBeNull();
    expect(tables.bot_thread_reviews[0].admin_reviewed_at).toBeNull();
  });

  it('saves feedback on single messages without touching the verdict or note, and back', async () => {
    Object.assign(tables.bot_thread_reviews[0], {
      admin_verdict: 'bad',
      admin_note: 'keep',
      transcript: [{ sender: 'customer' }, { sender: 'bot' }],
      updated_at: '2026-10-08T00:00:00Z',
    });
    const patch = (body: object) =>
      PATCH(
        new Request(url, {
          method: 'PATCH',
          body: JSON.stringify({ id: 'r-fail', ...body }),
        })
      );
    const change = { action: 'change', message_index: 1, text: ' I am Asha ' };
    expect((await patch({ feedback: change })).status).toBe(200);
    const saved = [{ ...change, text: 'I am Asha' }];
    expect(tables.bot_thread_reviews[0]).toMatchObject({
      admin_verdict: 'bad',
      admin_note: 'keep',
      admin_feedback: saved,
    });
    expect((await patch({ adminVerdict: 'good' })).status).toBe(200);
    expect(tables.bot_thread_reviews[0]).toMatchObject({
      admin_verdict: 'good',
      admin_note: 'keep',
      admin_feedback: saved,
    });
    for (const feedback of [
      'text',
      [change],
      { ...change, message_index: 0 },
      { ...change, message_index: 2 },
      { ...change, text: ' ' },
      { ...change, action: 'shout' },
    ]) {
      expect((await patch({ feedback })).status).toBe(400);
    }
    expect((await patch({})).status).toBe(400);
    expect((await patch({ id: 'nope', feedback: change })).status).toBe(404);
    expect(tables.bot_thread_reviews[0].admin_feedback).toEqual(saved);

    const add = { action: 'add', message_index: 0, text: 'Hello' };
    await patch({ feedback: add });
    expect(tables.bot_thread_reviews[0].admin_feedback).toEqual([
      add,
      ...saved,
    ]);
    const remove = { action: 'remove', message_index: 1, text: '' };
    await patch({ feedback: remove });
    expect(tables.bot_thread_reviews[0].admin_feedback).toEqual([add, remove]);
    await patch({ feedback: { ...remove, text: null } });
    expect(tables.bot_thread_reviews[0].admin_feedback).toEqual([add]);
  });

  it('refuses feedback when the thread changed between reading and saving', async () => {
    const row = tables.bot_thread_reviews[0];
    Object.assign(row, { transcript: [{ sender: 'bot' }], admin_feedback: [] });
    let reads = 0;
    Object.defineProperty(row, 'updated_at', {
      enumerable: true,
      get: () => `version-${(reads += 1)}`,
    });
    const res = await PATCH(
      new Request(url, {
        method: 'PATCH',
        body: JSON.stringify({
          id: 'r-fail',
          feedback: { action: 'remove', message_index: 0, text: '' },
        }),
      })
    );
    expect(res.status).toBe(409);
    expect(row.admin_feedback).toEqual([]);
  });

  it('rejects an unknown verdict and an unknown thread', async () => {
    expect(
      (
        await PATCH(
          new Request(url, {
            method: 'PATCH',
            body: JSON.stringify({ id: 'r-fail', adminVerdict: 'meh' }),
          })
        )
      ).status
    ).toBe(400);
    expect(
      (
        await PATCH(
          new Request(url, {
            method: 'PATCH',
            body: JSON.stringify({ id: 'nope', adminVerdict: 'good' }),
          })
        )
      ).status
    ).toBe(404);
  });
});
