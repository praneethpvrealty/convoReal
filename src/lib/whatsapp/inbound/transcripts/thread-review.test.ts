import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memorySupabase } from '@/test/memory-supabase';

vi.mock('@/lib/ai/gemini', () => ({
  generateJson: vi.fn(
    async () => '{"score": 90, "summary": "fine", "issues": []}'
  ),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db }));

import {
  CLAIM_STALE_MS,
  buildJudgePrompt,
  decideVerdict,
  parseJudgeReply,
  runBotThreadReview,
} from './thread-review';
import { fixtureFromReview } from './fixture-export';

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let db: ReturnType<typeof memorySupabase>;

const NOW = new Date('2026-10-07T23:30:00Z');
const at = (minutesAgo: number) =>
  new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();

function seed() {
  tables = {
    conversations: [
      { id: 'conv-1', account_id: 'acc-1', contact_id: 'c-1' },
      { id: 'conv-old', account_id: 'acc-1', contact_id: 'c-2' },
    ],
    contacts: [
      { id: 'c-1', created_at: at(60) },
      { id: 'c-2', created_at: '2026-01-01T00:00:00Z' },
    ],
    messages: [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'template',
        template_name: 'lead_welcome_utility',
        content_text:
          'Hi Sunil, thanks for your interest. Kindly let me know your requirements and budget, I will share the appropriate properties.',
        created_at: at(59),
      },
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'template',
        template_name: 'listing_status_notice',
        content_text: 'The listing you enquired about is no longer available.',
        created_at: at(58),
      },
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: '🔘 Button: "Show Properties"',
        created_at: at(57),
      },
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text:
          "Great to hear from you, Sunil 👍 You're back on our radar. Call me on +91 (99860) 54104 or write to sunil@example.com.",
        created_at: at(56),
      },
      // A staff note the lead never saw.
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: true,
        content_type: 'text',
        content_text: 'Internal: location request raised for Sunil.',
        created_at: at(55),
      },
      // Older than the lookback: not reviewed tonight.
      {
        conversation_id: 'conv-old',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Here it is: https://x/?property_id=p1',
        created_at: at(60 * 24 * 8),
      },
    ],
    bot_thread_reviews: [],
  };
  db = memorySupabase(tables, { bot_thread_review_windows: candidates });
}

/** What bot_thread_review_windows computes in SQL, over the tables. */
function candidates(args: Record<string, unknown>) {
  const floors = tables.bot_thread_reviews
    .map((r) => r.window_start)
    .filter((v): v is string => typeof v === 'string')
    .sort();
  const since =
    floors[0] && floors[0] < String(args.p_since)
      ? floors[0]
      : String(args.p_since);
  const exclude = new Set((args.p_exclude as string[]) ?? []);
  const liveClaimAfter = new Date(Date.now() - CLAIM_STALE_MS).toISOString();
  const upTo = new Map<string, string>();
  for (const r of tables.bot_thread_reviews) {
    if (r.judged_at == null && String(r.reviewed_at) <= liveClaimAfter)
      continue;
    const id = String(r.conversation_id);
    const end = String(r.window_end ?? '');
    if (end > (upTo.get(id) ?? '')) upTo.set(id, end);
  }
  const spans = new Map<string, { from: string; first: string }>();
  for (const m of tables.messages) {
    if (m.sender_type !== 'bot' || m.private !== false || m.status === 'failed')
      continue;
    const id = String(m.conversation_id);
    if (exclude.has(id)) continue;
    const at = String(m.created_at);
    const from = upTo.get(id) ?? since;
    if (at < since || at <= from) continue;
    const span = spans.get(id);
    if (!span || at < span.first) spans.set(id, { from, first: at });
  }
  return [...spans]
    .sort((a, b) => a[1].first.localeCompare(b[1].first))
    .slice(0, Number(args.p_limit))
    .map(([id, span]) => ({
      conversation_id: id,
      account_id:
        (tables.conversations.find((c) => c.id === id)?.account_id as string) ??
        null,
      from_at: span.from,
      first_bot_at: span.first,
    }));
}

describe('[CNV-006] runBotThreadReview', () => {
  beforeEach(seed);

  it('reads each thread the bot wrote in, records the rule violations and the judge verdict once', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () =>
        '```json\n{"score": 40, "summary": "Contradicts itself.", "issues": [{"kind": "contradiction", "message_index": 1, "note": "Promised then withdrew."}]}\n```'
    );

    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });

    expect(result).toEqual({
      threads: 1,
      reviewed: 1,
      skipped: 0,
      failed: 0,
      verdicts: { pass: 0, fail: 1, unscored: 0 },
      budgetExhausted: false,
    });
    const [row] = tables.bot_thread_reviews;
    expect(row.account_id).toBe('acc-1');
    expect(row.conversation_id).toBe('conv-1');
    expect(row.contact_id).toBe('c-1');
    expect(row.review_day).toBe('2026-10-08');
    expect(row.verdict).toBe('fail');
    expect(row.score).toBe(40);
    expect(row.summary).toBe('Contradicts itself.');
    expect(
      (row.rule_violations as Array<{ rule: string }>).map((v) => v.rule)
    ).toEqual(
      expect.arrayContaining([
        'contradictory-arrival',
        'returning-copy-for-new-lead',
        'promise-without-listing',
      ])
    );
    expect(row.issues).toEqual([
      {
        kind: 'contradiction',
        message_index: 1,
        note: 'Promised then withdrew.',
      },
    ]);

    // The judge reads the thread with the lead's number and email masked,
    // and never sees a private staff note.
    const prompt = judge.mock.calls[0][0] as string;
    expect(prompt).not.toContain('Internal: location request');
    expect((row.transcript as unknown[]).length).toBe(4);
    expect(prompt).toContain('[0] BOT (template)');
    expect(prompt).toContain('[number]');
    expect(prompt).toContain('[email]');
    expect(prompt).not.toContain('99860');
    expect(prompt).not.toContain('sunil@example.com');

    // A rerun the same night costs nothing.
    const again = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(again.threads).toBe(0);
    expect(again.reviewed).toBe(0);
    expect(judge).toHaveBeenCalledTimes(1);
    expect(tables.bot_thread_reviews).toHaveLength(1);
    expect(tables.bot_thread_reviews[0].judged_at).toBeTruthy();
  });

  it("[CNV-006] leaves out a thread with one of the account's own team members", async () => {
    tables.contacts[0].phone = '+91 99002 77111';
    tables.profiles = [
      { id: 'u-1', account_id: 'acc-2', phone: '9988776655' },
      { id: 'u-2', account_id: 'acc-1', phone: '919900277111' },
    ];
    const judge = vi.fn(async () => '{"score": 90, "issues": []}');

    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });

    expect(result.reviewed).toBe(0);
    expect(result.skipped).toBe(1);
    expect(judge).not.toHaveBeenCalled();
    expect(tables.bot_thread_reviews).toHaveLength(0);

    tables.profiles = [{ id: 'u-1', account_id: 'acc-2', phone: '9900277111' }];
    const other = await runBotThreadReview({
      db: db as never,
      now: new Date(NOW.getTime() + 60_000),
      judge,
    });
    expect(other.reviewed).toBe(1);
  });

  it("[CNV-006] keeps a thread due when the account's team cannot be read, rather than judging it", async () => {
    tables.contacts[0].phone = '+91 99002 77111';
    const from = db.from.bind(db);
    (db as unknown as { from: unknown }).from = (table: string) => {
      const builder = from(table);
      if (table !== 'profiles') return builder;
      const failing = builder as unknown as Record<string, unknown>;
      failing.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve(
          resolve({ data: null, error: { message: 'statement timeout' } })
        );
      return builder;
    };
    const judge = vi.fn(async () => '{"score": 90, "issues": []}');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });

    expect(result.failed).toBe(1);
    expect(result.reviewed).toBe(0);
    expect(judge).not.toHaveBeenCalled();
    expect(tables.bot_thread_reviews).toHaveLength(0);
    spy.mockRestore();
  });

  it('releases the claim when the judge throws, so the thread is retried, and records unscored only when the judge answered without a score', async () => {
    const failing = vi.fn(async () => {
      throw new Error('model down');
    });
    const first = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: failing,
    });
    expect(first).toMatchObject({ threads: 1, reviewed: 0, failed: 1 });
    expect(tables.bot_thread_reviews).toHaveLength(0);

    const retry = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
    });
    expect(retry.reviewed).toBe(1);
    expect(tables.bot_thread_reviews[0].verdict).toBe('fail');
    expect(tables.bot_thread_reviews[0].score).toBe(90);

    tables.bot_thread_reviews = [];
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: 'any plots in JP Nagar?',
        created_at: at(10),
      },
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Here is one: https://x/?property_id=p1&v=c',
        created_at: at(9),
      },
    ];
    await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => 'not json',
    });
    expect(tables.bot_thread_reviews[0].verdict).toBe('unscored');
    expect(tables.bot_thread_reviews[0].judged_at).toBeTruthy();
  });

  it('takes over a claim a dead run left behind, and leaves a live one alone', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    tables.bot_thread_reviews = [
      {
        id: 'stale',
        conversation_id: 'conv-1',
        review_day: '2026-10-08',
        verdict: 'unscored',
        score: null,
        window_end: NOW.toISOString(),
        reviewed_at: new Date(
          Date.now() - CLAIM_STALE_MS - 60_000
        ).toISOString(),
        judged_at: null,
      },
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(result).toMatchObject({ threads: 1, reviewed: 1 });
    expect(tables.bot_thread_reviews).toHaveLength(1);
    expect(tables.bot_thread_reviews[0]).toMatchObject({
      id: 'stale',
      score: 90,
      verdict: 'fail',
    });
    expect(tables.bot_thread_reviews[0].judged_at).toBeTruthy();

    tables.bot_thread_reviews = [
      {
        id: 'live',
        conversation_id: 'conv-1',
        review_day: '2026-10-08',
        verdict: 'unscored',
        window_end: NOW.toISOString(),
        reviewed_at: new Date().toISOString(),
        judged_at: null,
      },
    ];
    const concurrent = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(concurrent.threads).toBe(0);
    expect(judge).toHaveBeenCalledTimes(1);
  });
});

describe('[CNV-006] collection', () => {
  beforeEach(seed);

  it('keeps the lead-up to the first unreviewed bot message under the cap, in reading order', async () => {
    tables.messages = Array.from({ length: 70 }, (_, i) => ({
      conversation_id: 'conv-1',
      account_id: 'acc-1',
      sender_type: 'customer',
      private: false,
      content_type: 'text',
      content_text: `message ${i}`,
      created_at: at(200 - i),
    }));
    tables.messages.push({
      conversation_id: 'conv-1',
      account_id: 'acc-1',
      sender_type: 'bot',
      private: false,
      content_type: 'text',
      content_text: 'Here it is: https://x/?property_id=p1&v=c',
      created_at: at(5),
    });

    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });

    expect(result.reviewed).toBe(1);
    const transcript = tables.bot_thread_reviews[0].transcript as Array<{
      text: string;
    }>;
    expect(transcript).toHaveLength(20);
    expect(transcript[0].text).toBe('message 51');
    expect(transcript[19].text).toContain('Here it is');
  });

  it('keeps the bot message the review is for when the lead writes on after it', async () => {
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Here it is: https://x/?property_id=p1&v=c',
        created_at: at(100),
      },
      ...Array.from({ length: 70 }, (_, i) => ({
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: `reply ${i}`,
        created_at: at(99 - i),
      })),
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
    });
    expect(result).toMatchObject({ reviewed: 1, skipped: 0 });
    const transcript = tables.bot_thread_reviews[0].transcript as Array<{
      text: string;
    }>;
    expect(transcript).toHaveLength(41);
    expect(transcript[0].text).toContain('Here it is');
    expect(transcript[1].text).toBe('reply 0');
    expect(transcript[40].text).toBe('reply 39');
  });

  it('reviews a deferred thread window by window, counting nothing the cap left out as covered', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    // Two exchanges three days apart, with more lead chatter between
    // them than one window holds.
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'First: https://x/?property_id=p1&v=c',
        created_at: at(60 * 24 * 3),
      },
      ...Array.from({ length: 45 }, (_, i) => ({
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: `chatter ${i}`,
        created_at: at(60 * 24 * 3 - 1 - i),
      })),
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Second: https://x/?property_id=p2&v=c',
        created_at: at(5),
      },
    ];

    const tonight = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(tonight.reviewed).toBe(1);
    expect(tables.bot_thread_reviews[0].window_end).toBe(at(60 * 24 * 3));
    expect(judge.mock.calls[0][0]).toContain('First:');
    expect(judge.mock.calls[0][0]).not.toContain('Second:');

    const tomorrow = await runBotThreadReview({
      db: db as never,
      now: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      judge,
    });
    expect(tomorrow.reviewed).toBe(1);
    expect(tables.bot_thread_reviews).toHaveLength(2);
    expect(tables.bot_thread_reviews[1].window_start).toBe(at(60 * 24 * 3));
    expect(tables.bot_thread_reviews[1].window_end).toBe(at(5));
    expect(judge.mock.calls[1][0]).toContain('Second:');
    expect(judge.mock.calls[1][0]).toContain('chatter 44');
    // The first exchange rides along as context, marked as such.
    expect(judge.mock.calls[1][0]).toContain('BOT (context)');
    expect(judge.mock.calls[1][0]).toContain('First:');
    const second = tables.bot_thread_reviews[1].transcript as Array<{
      text: string;
      context?: boolean;
    }>;
    expect(second[0]).toMatchObject({ context: true });
    expect(second[0].text).toContain('First:');
    expect(second.filter((m) => m.context)).toHaveLength(1);
  });

  it('carries context across windows so a rule that spans them still fires, only on the new bubble', async () => {
    const judge = async () => '{"score": 90, "issues": []}';
    const unavailable = (minutesAgo: number) => ({
      conversation_id: 'conv-1',
      account_id: 'acc-1',
      sender_type: 'bot',
      private: false,
      content_type: 'text',
      content_text:
        'That listing is no longer available. Browse every live listing any time: https://x/?v=c',
      created_at: at(minutesAgo),
    });
    tables.messages = [
      unavailable(60 * 24 * 3),
      ...Array.from({ length: 45 }, (_, i) => ({
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: `chatter ${i}`,
        created_at: at(60 * 24 * 3 - 1 - i),
      })),
      unavailable(5),
    ];
    await runBotThreadReview({ db: db as never, now: NOW, judge });
    await runBotThreadReview({
      db: db as never,
      now: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      judge,
    });
    const rules = (row: Row) =>
      (row.rule_violations as Array<{ rule: string; index: number }>).map(
        (v) => v.rule
      );
    expect(rules(tables.bot_thread_reviews[0])).not.toContain(
      'unavailable-repeated'
    );
    expect(rules(tables.bot_thread_reviews[1])).toContain(
      'unavailable-repeated'
    );
    const [repeat] = (
      tables.bot_thread_reviews[1].rule_violations as Array<{
        rule: string;
        index: number;
      }>
    ).filter((v) => v.rule === 'unavailable-repeated');
    const transcript = tables.bot_thread_reviews[1].transcript as Array<{
      context?: boolean;
    }>;
    expect(transcript[repeat.index].context).toBeUndefined();
    expect(tables.bot_thread_reviews[1].verdict).toBe('fail');
  });

  it('ignores a thread whose only bot activity is a private note', async () => {
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: true,
        content_type: 'text',
        content_text: 'Internal note',
        created_at: at(5),
      },
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
    });
    expect(result).toMatchObject({ threads: 0, reviewed: 0 });
  });

  it('continues in batches past the per-batch limit and past threads already reviewed', async () => {
    tables.conversations = ['a', 'b', 'c', 'd'].map((id) => ({
      id: `conv-${id}`,
      account_id: 'acc-1',
      contact_id: null,
    }));
    tables.messages = ['a', 'b', 'c', 'd'].flatMap((id, i) =>
      Array.from({ length: 3 }, (_, j) => ({
        conversation_id: `conv-${id}`,
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: `https://x/?v=${id}${j}`,
        created_at: at(10 + i * 10 + j),
      }))
    );
    tables.bot_thread_reviews = [
      {
        conversation_id: 'conv-a',
        review_day: '2026-10-08',
        verdict: 'pass',
        window_end: NOW.toISOString(),
        judged_at: NOW.toISOString(),
      },
    ];

    const judge = async () => '{"score": 90, "issues": []}';
    // Batches of two: one run still covers the window.
    const first = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
      limit: 2,
    });
    expect(first).toMatchObject({
      threads: 3,
      reviewed: 3,
      budgetExhausted: false,
    });
    expect(
      tables.bot_thread_reviews.map((r) => r.conversation_id).sort()
    ).toEqual(['conv-a', 'conv-b', 'conv-c', 'conv-d']);

    const second = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
      limit: 2,
    });
    expect(second).toMatchObject({ threads: 0, reviewed: 0 });
  });

  it('reviews a thread again on a later day when the bot wrote after its last review', async () => {
    const judge = async () => '{"score": 90, "issues": []}';
    tables.bot_thread_reviews = [
      {
        conversation_id: 'conv-1',
        review_day: '2026-10-07',
        verdict: 'pass',
        window_end: at(60 * 24),
        judged_at: at(60 * 24),
      },
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(result.reviewed).toBe(1);
    expect(tables.bot_thread_reviews).toHaveLength(2);

    // Nothing new since that review: not reviewed again.
    tables.bot_thread_reviews = [
      {
        conversation_id: 'conv-1',
        review_day: '2026-10-07',
        verdict: 'pass',
        window_end: at(30),
        judged_at: at(30),
      },
    ];
    const again = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(again.threads).toBe(0);
  });

  it('keeps a bubble an agent hid from the inbox, since the lead still received it', async () => {
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        deleted_at: at(1),
        content_type: 'text',
        content_text: 'Here it is: https://x/?property_id=p1&v=c',
        created_at: at(5),
      },
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
    });
    expect(result.reviewed).toBe(1);
    expect(
      (tables.bot_thread_reviews[0].transcript as Array<{ text: string }>)[0]
        .text
    ).toContain('Here it is');
  });

  it('never counts a delivery Meta reported as failed', async () => {
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        status: 'failed',
        content_type: 'text',
        content_text: 'Never arrived',
        created_at: at(5),
      },
    ];
    const judge = async () => '{"score": 90, "issues": []}';
    expect(
      await runBotThreadReview({ db: db as never, now: NOW, judge })
    ).toMatchObject({ threads: 0 });

    tables.messages.push({
      conversation_id: 'conv-1',
      account_id: 'acc-1',
      sender_type: 'bot',
      private: false,
      status: 'delivered',
      content_type: 'text',
      content_text: 'Here it is: https://x/?property_id=p1&v=c',
      created_at: at(4),
    });
    await runBotThreadReview({ db: db as never, now: NOW, judge });
    const transcript = tables.bot_thread_reviews[0].transcript as Array<{
      text: string;
    }>;
    expect(transcript.map((m) => m.text)).toEqual([
      'Here it is: https://x/?property_id=p1&v=c',
    ]);
  });

  it('reads a thread picked up nights later around its own exchange', async () => {
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'customer',
        private: false,
        content_type: 'text',
        content_text: 'any plots?',
        created_at: at(60 * 24 * 3 + 30),
      },
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Here it is: https://x/?property_id=p1&v=c',
        created_at: at(60 * 24 * 3),
      },
    ];
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
    });
    expect(result.reviewed).toBe(1);
    const transcript = tables.bot_thread_reviews[0].transcript as Array<{
      text: string;
    }>;
    expect(transcript.map((m) => m.text)).toEqual([
      'any plots?',
      'Here it is: https://x/?property_id=p1&v=c',
    ]);
  });

  it("reviews the oldest due thread first, so a night's leftovers go ahead of new traffic", async () => {
    tables.conversations = ['old', 'new'].map((id) => ({
      id: `conv-${id}`,
      account_id: 'acc-1',
      contact_id: null,
    }));
    tables.messages = [
      {
        conversation_id: 'conv-new',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'https://x/?v=new',
        created_at: at(5),
      },
      {
        conversation_id: 'conv-old',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'https://x/?v=old',
        created_at: at(60 * 24 * 2),
      },
    ];
    const judged: string[] = [];
    await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async (prompt) => {
        judged.push(prompt.includes('?v=old') ? 'old' : 'new');
        return '{"score": 90, "issues": []}';
      },
      limit: 1,
    });
    expect(judged).toEqual(['old', 'new']);
  });

  it('never ages out activity after the first review on record', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    // Without a review on record, the eight-day-old thread is past the
    // first run's floor.
    const first = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(first.threads).toBe(1);

    // With the review live since three weeks ago, it is due.
    tables.bot_thread_reviews = [
      {
        conversation_id: 'conv-1',
        review_day: '2026-10-08',
        verdict: 'pass',
        window_start: at(60 * 24 * 21),
        window_end: NOW.toISOString(),
        judged_at: NOW.toISOString(),
      },
    ];
    const second = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge,
    });
    expect(second.threads).toBe(1);
    expect(tables.bot_thread_reviews.at(-1)?.conversation_id).toBe('conv-old');
  });

  it('watermarks the activity it read, so a thread a later batch found is not judged again tomorrow', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    tables.messages = [
      {
        conversation_id: 'conv-1',
        account_id: 'acc-1',
        sender_type: 'bot',
        private: false,
        content_type: 'text',
        content_text: 'Here it is: https://x/?property_id=p1&v=c',
        created_at: at(-5),
      },
    ];
    await runBotThreadReview({ db: db as never, now: NOW, judge });
    expect(tables.bot_thread_reviews[0].window_end).toBe(at(-5));

    const tomorrow = await runBotThreadReview({
      db: db as never,
      now: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      judge,
    });
    expect(tomorrow.threads).toBe(0);
    expect(judge).toHaveBeenCalledTimes(1);
  });

  it('fails a thread rather than finalising a partial read', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    const flaky = {
      ...db,
      from(table: string) {
        const builder = db.from(table);
        if (table !== 'contacts') return builder;
        return {
          ...builder,
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: null,
                error: { message: 'connection reset' },
              }),
            }),
          }),
        };
      },
    };
    const result = await runBotThreadReview({
      db: flaky as never,
      now: NOW,
      judge,
    });
    expect(result).toMatchObject({ threads: 1, reviewed: 0, failed: 1 });
    expect(tables.bot_thread_reviews).toHaveLength(0);
    expect(judge).not.toHaveBeenCalled();
  });

  it('stops at the time budget and says so', async () => {
    const result = await runBotThreadReview({
      db: db as never,
      now: NOW,
      judge: async () => '{"score": 90, "issues": []}',
      budgetMs: 0,
    });
    expect(result).toMatchObject({
      threads: 0,
      reviewed: 0,
      budgetExhausted: true,
    });
  });

  it('claims the row before judging, so an overlapping run never judges the same thread', async () => {
    const judge = vi.fn<(prompt: string, system: string) => Promise<string>>(
      async () => '{"score": 90, "issues": []}'
    );
    const raced = {
      ...db,
      from(table: string) {
        const builder = db.from(table);
        if (table !== 'bot_thread_reviews') return builder;
        return {
          ...builder,
          insert: () => ({
            select: () => ({
              single: async () => ({
                data: null,
                error: { code: '23505', message: 'duplicate key' },
              }),
            }),
          }),
        };
      },
    };

    const result = await runBotThreadReview({
      db: raced as never,
      now: NOW,
      judge,
    });

    expect(result).toMatchObject({ threads: 1, reviewed: 0, skipped: 1 });
    expect(judge).not.toHaveBeenCalled();
  });
});

describe('[CNV-006] judge plumbing', () => {
  it('parses a fenced reply, clamps the score and bounds the issues', () => {
    expect(
      parseJudgeReply(
        '```json\n{"score": 140, "issues": [{"kind": "tone", "note": "x"}, "junk"]}\n```'
      )
    ).toEqual({
      score: 100,
      summary: null,
      issues: [{ kind: 'tone', message_index: null, note: 'x' }],
    });
    expect(parseJudgeReply('not json')).toEqual({
      score: null,
      summary: null,
      issues: [],
    });
  });

  it('fails on any rule violation, passes at 70 and above, and is unscored without a score', () => {
    const violation = { rule: 'self-praise' as const, index: 0, note: '' };
    expect(decideVerdict([violation], 95)).toBe('fail');
    expect(decideVerdict([], 69)).toBe('fail');
    expect(decideVerdict([], 70)).toBe('pass');
    expect(decideVerdict([], null)).toBe('unscored');
  });

  it('numbers every bubble so the judge can point at one', () => {
    const prompt = buildJudgePrompt(
      [
        { sender: 'customer', kind: 'text', text: 'hi' },
        { sender: 'bot', kind: 'interactive', text: 'Pick one' },
      ],
      { contactCreatedAt: null, now: NOW.toISOString() }
    );
    expect(prompt).toContain('[0] CUSTOMER:\nhi');
    expect(prompt).toContain('[1] BOT (interactive):\nPick one');
  });
});

describe('[CNV-006] check-in counts given to the judge', () => {
  const checkIn = (property: string, context = false) => ({
    sender: 'bot' as const,
    kind: 'template' as const,
    templateName: 'enquiry_checkin_notice',
    text: `Property: ${property}`,
    context,
  });
  const reply = (text: string) => ({
    sender: 'customer' as const,
    kind: 'text' as const,
    text,
  });
  const promptOf = (transcript: Parameters<typeof buildJudgePrompt>[0]) =>
    buildJudgePrompt(transcript, {
      contactCreatedAt: null,
      now: NOW.toISOString(),
    });

  it('counts only unanswered check-ins on the same property, even when the person wrote about something else since', () => {
    const prompt = promptOf([
      checkIn('Villa', true),
      checkIn('Villa', true),
      checkIn('Plot', true),
      { sender: 'agent', kind: 'text', text: 'Another option' },
      reply('What is the rent on this one?'),
      checkIn('Villa'),
    ]);
    expect(prompt).toContain(
      'Fact: bubble [5] is a check-in; 2 earlier check-in(s)'
    );
    expect(prompt.match(/Fact:/g)).toHaveLength(1);
  });

  it('starts the count again once a check-in is answered', () => {
    expect(
      promptOf([
        checkIn('Villa', true),
        checkIn('Villa', true),
        reply('Still considering it'),
        checkIn('Villa', true),
        checkIn('Villa'),
      ])
    ).toContain('1 earlier check-in(s)');
  });

  it('takes a late tap on the check-in button as its answer', () => {
    const late = (text: string) =>
      promptOf([
        checkIn('Villa', true),
        checkIn('Villa', true),
        { sender: 'bot', kind: 'text', text: 'Another update' },
        reply(text),
        checkIn('Villa'),
      ]);
    expect(late('🔘 Button: "Still considering it"')).toContain(
      '0 earlier check-in(s)'
    );
    expect(late('Send the other one')).toContain('2 earlier check-in(s)');
  });

  it('says nothing for a thread without a new check-in', () => {
    expect(promptOf([checkIn('Villa', true), reply('ok')])).not.toContain(
      'Fact:'
    );
  });
});

describe('[CNV-006] fixtureFromReview', () => {
  it('turns a reviewed thread into a fixture the rules must keep failing', () => {
    const fixture = JSON.parse(
      fixtureFromReview({
        review_day: '2026-10-08',
        conversation_id: 'conv-12345678-rest',
        transcript: [
          {
            sender: 'bot',
            kind: 'template',
            templateName: 'x',
            text: 'Call +91 99860 54104',
            at: '2026-10-07T10:00:00Z',
          },
          { sender: 'customer', kind: 'text', text: 'ok' },
        ],
        rule_violations: [
          { rule: 'self-praise' },
          { rule: 'self-praise' },
          { rule: 'bot-burst' },
        ],
        contacts: { created_at: '2026-10-07T09:00:00Z' },
      })
    );
    expect(fixture.id).toBe('2026-10-08-conv-123');
    expect(fixture.context).toEqual({
      contactCreatedAt: '2026-10-07T09:00:00Z',
      maxBotBubblesPerTurn: 2,
    });
    expect(fixture.expectedViolations).toEqual(['self-praise', 'bot-burst']);
    expect(fixture.transcript[0]).toEqual({
      sender: 'bot',
      kind: 'template',
      templateName: 'x',
      at: '2026-10-07T10:00:00Z',
      text: 'Call [number]',
    });
  });
});
