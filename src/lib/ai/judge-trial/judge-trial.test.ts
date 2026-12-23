import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { checkTranscript } from '@/lib/whatsapp/inbound/transcripts/transcript-rules';
import { MAX_BUDGET_USD, TrialBudget } from './budget';
import {
  CANDIDATES,
  costUsd,
  worstCaseUsd,
  type CandidateId,
  type TokenUsage,
} from './candidates';
import { openAiBlockers, parseDataset, type Clearance } from './dataset';
import { exportLabelledReviews, maskForTrial } from './export-reviews';
import { collectLessons, renderLessons } from './lessons';
import { compare, quality, recommend, wilson } from './metrics';
import {
  JudgeCallError,
  geminiJudge,
  openAiJudge,
  type JudgeCall,
} from './providers';
import { renderReport } from './report';
import { planWorstCaseUsd, runTrial, type TrialResult } from './run';
import synthetic from './synthetic-threads.json';

const dataset = parseDataset(synthetic);
const small = { ...dataset, threads: dataset.threads.slice(0, 5) };
const NOW = new Date('2026-12-23T00:00:00Z');
const usage = (over: Partial<TokenUsage> = {}): TokenUsage => ({
  input: 1000,
  cached: 0,
  cacheWrite: 0,
  output: 100,
  reasoning: 0,
  ...over,
});
const reply = (score: number, over: Partial<TokenUsage> = {}) => ({
  text: JSON.stringify({ score, summary: 's', issues: [] }),
  usage: usage(over),
  servedModel: 'served',
});
const answering =
  (score: number): JudgeCall =>
  async () =>
    reply(score);
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const row = (
  threadId: string,
  candidate: CandidateId,
  label: 'good' | 'bad',
  score: number | null
): TrialResult => ({
  threadId,
  candidate,
  label,
  score,
  verdict: score === null ? 'unscored' : score < 70 ? 'fail' : 'pass',
  servedBy: candidate,
  reason: score === null ? 'x' : null,
  issues: [],
  summary: null,
  usage: usage(),
  costUsd: 0.01,
  latencyMs: 10,
  servedModel: null,
});

describe('cost and budget', () => {
  it('bills cached, cache-written and plain input at their own rates', () => {
    expect(
      costUsd(
        CANDIDATES.astra,
        usage({ input: 1_000_000, cached: 200_000, cacheWrite: 300_000 })
      )
    ).toBeCloseTo(0.5 * 8 + 0.2 * 0.4 + 0.3 * 10 + 0.0001 * 40);
  });

  it('bounds a prompt in an Indian script by its bytes', () => {
    const kannada = 'ಮನೆ ಬೇಕು'.repeat(100);
    const bytes = Buffer.byteLength(kannada);
    expect(worstCaseUsd(CANDIDATES.sol, kannada, '')).toBeGreaterThan(
      costUsd(CANDIDATES.sol, usage({ input: bytes, output: 4000 }))
    );
  });

  it('refuses a call whose worst case no longer fits, counting calls in flight', () => {
    const budget = new TrialBudget(1);
    const first = budget.reserve(0.6);
    expect(budget.reserve(0.6)).toBeNull();
    first?.settle(0.1);
    first?.settle(0.1);
    expect(budget.spentUsd).toBeCloseTo(0.1);
    expect(budget.reserve(0.6)).not.toBeNull();
  });

  it.each([0, -1, NaN, MAX_BUDGET_USD + 1])('refuses a cap of %s', (cap) => {
    expect(() => new TrialBudget(cap)).toThrow();
  });
});

describe('providers', () => {
  it('asks OpenAI not to store the call and reads reasoning and cache use', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        status: 'completed',
        model: 'gpt-6.2-sol-x',
        output: [
          { type: 'reasoning' },
          { content: [{ type: 'output_text', text: '{"score":80}' }] },
        ],
        usage: {
          input_tokens: 50,
          output_tokens: 30,
          input_tokens_details: { cached_tokens: 5, cache_write_tokens: 6 },
          output_tokens_details: { reasoning_tokens: 20 },
        },
      })
    );
    const answer = await openAiJudge('k', fetcher as typeof fetch)(
      CANDIDATES.sol,
      'p',
      's'
    );
    expect(answer.usage).toEqual({
      input: 50,
      cached: 5,
      cacheWrite: 6,
      output: 30,
      reasoning: 20,
    });
    const body = JSON.parse(String(fetcher.mock.calls[0][1]?.body));
    expect(body).toMatchObject({ model: 'gpt-6.2-sol', store: false });
  });

  it('reports a cut-off answer with what it was billed', async () => {
    const fetcher = async () =>
      jsonResponse({
        status: 'incomplete',
        incomplete_details: { reason: 'max_output_tokens' },
        output: [],
        usage: { input_tokens: 50, output_tokens: 4000 },
      });
    await expect(
      openAiJudge('k', fetcher as typeof fetch)(CANDIDATES.sol, 'p', 's')
    ).rejects.toMatchObject({
      kind: 'reply',
      usage: { input: 50, output: 4000 },
    });
  });

  it.each([
    [429, { message: 'slow down' }, 'retry'],
    [429, { message: 'quota', code: 'insufficient_quota' }, 'stop'],
    [429, { message: 'Your prepayment credits are depleted.' }, 'stop'],
    [401, { message: 'bad key' }, 'stop'],
    [503, { message: 'overloaded' }, 'retry'],
  ])('sorts HTTP %s %o into %s', async (status, error, kind) => {
    const fetcher = async () => jsonResponse({ error }, status);
    await expect(
      geminiJudge('k', fetcher as typeof fetch)(
        CANDIDATES['flash-lite'],
        'p',
        's'
      )
    ).rejects.toMatchObject({ kind, usage: 'unbilled' });
  });

  it('keeps the key out of the Gemini URL and matches the nightly settings', async () => {
    const fetcher = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: '{}' }] } }],
        usageMetadata: {
          promptTokenCount: 5,
          candidatesTokenCount: 2,
          thoughtsTokenCount: 3,
        },
      })
    );
    const answer = await geminiJudge('secret', fetcher as typeof fetch)(
      CANDIDATES['flash-lite'],
      'p',
      's'
    );
    expect(answer.usage.output).toBe(5);
    expect(String(fetcher.mock.calls[0][0])).not.toContain('secret');
    expect(
      JSON.parse(String(fetcher.mock.calls[0][1]?.body)).generationConfig
    ).toEqual({
      responseMimeType: 'application/json',
      temperature: 0,
      maxOutputTokens: 800,
    });
  });
});

describe('running the trial', () => {
  const base = {
    dataset: small,
    challengers: ['sol', 'astra'] as CandidateId[],
    retryDelayMs: 0,
  };

  it('[CNV-017] gives every candidate the same prompt', async () => {
    const seen: string[] = [];
    const judge: JudgeCall = async (_c, prompt) => {
      seen.push(prompt);
      return reply(90);
    };
    await runTrial({
      ...base,
      dataset: { ...small, threads: small.threads.slice(0, 1) },
      budget: new TrialBudget(2),
      judges: { gemini: judge, openai: judge },
    });
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
  });

  it('[CNV-017] falls back to Flash-Lite, stops a dead provider and never scores the fallback as its own', async () => {
    const openai = vi.fn(async () => {
      throw new JudgeCallError('HTTP 401', 'stop', 'unbilled');
    });
    const results = await runTrial({
      ...base,
      challengers: ['sol'],
      budget: new TrialBudget(2),
      judges: { gemini: answering(90), openai },
    });
    expect(openai).toHaveBeenCalledTimes(1);
    const sol = results.filter((r) => r.candidate === 'sol');
    expect(sol).toHaveLength(5);
    expect(sol.every((r) => r.servedBy === 'flash-lite')).toBe(true);
    expect(sol.every((r) => r.verdict === 'pass' && r.score === null)).toBe(
      true
    );
    expect(quality(results, 'sol').agreement).toBeNull();
  });

  it('falls back to the rules when Flash-Lite fails too', async () => {
    const down: JudgeCall = async () => {
      throw new JudgeCallError('HTTP 503', 'retry', 'unbilled');
    };
    const results = await runTrial({
      ...base,
      budget: new TrialBudget(2),
      judges: { gemini: down, openai: down },
    });
    expect(results.every((r) => r.servedBy === 'rules')).toBe(true);
    expect(results.every((r) => r.verdict === 'unscored')).toBe(true);
  });

  it('retries a busy provider once', async () => {
    let calls = 0;
    const flaky: JudgeCall = async () => {
      calls += 1;
      if (calls === 1) throw new JudgeCallError('busy', 'retry', 'unbilled');
      return reply(40);
    };
    const [first] = await runTrial({
      ...base,
      challengers: [],
      budget: new TrialBudget(2),
      judges: { gemini: flaky },
    });
    expect(first).toMatchObject({ score: 40, reason: null });
  });

  it('[CNV-017] never spends past the cap, even when every call costs its worst case', async () => {
    const budget = new TrialBudget(0.5);
    const greedy: JudgeCall = async () => {
      throw new Error('timeout');
    };
    const steady: JudgeCall = async (c) =>
      reply(50, { output: c.maxOutputTokens, input: 3000 });
    const results = await runTrial({
      ...base,
      dataset,
      budget,
      judges: { gemini: greedy, openai: steady },
    });
    expect(budget.spentUsd).toBeLessThanOrEqual(0.5);
    expect(results.some((r) => r.reason === 'budget cap reached')).toBe(true);
    expect(results.reduce((s, r) => s + r.costUsd, 0)).toBeCloseTo(
      budget.spentUsd
    );
  });

  it('charges the worst case when a call dies without a bill', async () => {
    const budget = new TrialBudget(2);
    await runTrial({
      ...base,
      dataset: { ...small, threads: small.threads.slice(0, 1) },
      challengers: [],
      budget,
      judges: {
        gemini: async () => {
          throw new JudgeCallError('No usable response', 'reply', null);
        },
      },
    });
    const plan = planWorstCaseUsd(
      { ...small, threads: small.threads.slice(0, 1) },
      ['flash-lite']
    );
    expect(budget.spentUsd).toBeCloseTo(plan['flash-lite']);
  });
});

describe('metrics', () => {
  it('matches hand-worked agreement, catch rate, kappa and ranking', () => {
    const q = quality(
      [
        row('a', 'sol', 'bad', 20),
        row('b', 'sol', 'bad', 80),
        row('c', 'sol', 'good', 90),
        row('d', 'sol', 'good', 95),
        row('e', 'sol', 'good', null),
      ],
      'sol'
    );
    expect(q).toMatchObject({
      threads: 5,
      scored: 4,
      fellBack: 1,
      agreement: 0.75,
      badCaught: 0.5,
      goodFlagged: 0,
      kappa: 0.5,
      ranking: 1,
    });
    expect(q.recordedAgreement).toBeCloseTo(0.6);
    expect(wilson(45, 50)?.[0]).toBeCloseTo(0.786, 2);
  });

  it('runs an exact McNemar test on the shared threads only', () => {
    const results = Array.from({ length: 6 }, (_, i) => [
      row(`t${i}`, 'astra', 'bad', 10),
      row(`t${i}`, 'sol', 'bad', 90),
    ]).flat();
    results.push(row('x', 'astra', 'bad', 10), row('x', 'sol', 'bad', null));
    const c = compare(results, 'astra', 'sol');
    expect(c).toMatchObject({ shared: 6, onlyARight: 6, onlyBRight: 0 });
    expect(c.p).toBeCloseTo(2 / 64);
  });

  it('[CNV-017] decides nothing on synthetic or thin data, and otherwise needs a clear win', () => {
    const build = (n: number, solRight: number) =>
      Array.from({ length: n }, (_, i) => {
        const label = i % 2 ? 'bad' : 'good';
        const right = label === 'bad' ? 20 : 90;
        const wrong = label === 'bad' ? 90 : 20;
        return [
          row(`t${i}`, 'flash-lite', label, i < 30 ? right : wrong),
          row(`t${i}`, 'sol', label, i < solRight ? right : wrong),
        ];
      }).flat();
    expect(recommend(build(50, 48), 'synthetic', ['sol'])).toMatch(/No model/);
    expect(recommend(build(20, 20), 'production', ['sol'])).toMatch(/No model/);
    expect(recommend(build(50, 32), 'production', ['sol'])).toMatch(/^Keep/);
    expect(recommend(build(50, 48), 'production', ['sol'])).toMatch(
      /^Consider sol/
    );
  });

  it('renders a report that names fallbacks and disagreements', () => {
    const results = small.threads.flatMap((t) => [
      row(t.id, 'flash-lite', t.label, 30),
      row(t.id, 'sol', t.label, null),
    ]);
    const report = renderReport({
      dataset: small,
      results,
      challengers: ['sol'],
      capUsd: 2,
      spentUsd: 0.1,
    });
    expect(report).toContain('## Fallbacks');
    expect(report).toContain('## Disagreements with the label');
    expect(report).toContain('No model decision');
  });
});

describe('lessons for the bot', () => {
  it('[CNV-017] pairs customer and bot messages from threads a person marked bad, never good ones', () => {
    const issue = (message_index: number | null) => ({
      kind: 'wrong-answer',
      message_index,
      note: 'ignored the price question',
    });
    const results = (['flash-lite', 'sol'] as CandidateId[]).flatMap((id) => [
      { ...row('bad-wrong-answer', id, 'bad', 20), issues: [issue(1)] },
      { ...row('good-direct-answer', id, 'good', 20), issues: [issue(1)] },
    ]);
    results[0].issues.push(issue(0), issue(null), issue(99));
    const lessons = collectLessons(dataset, results);
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({
      threadId: 'bad-wrong-answer',
      customer: 'What is the final price?',
      judges: ['flash-lite', 'sol'],
    });
    expect(renderLessons(dataset, lessons)).toContain(
      'Nothing here has changed'
    );
  });

  it('puts what a person suggested first, from good threads too', () => {
    const [thread] = dataset.threads;
    const sheet = renderLessons(
      {
        ...dataset,
        threads: [
          {
            ...thread,
            feedback: [
              { action: 'change', message_index: 1, text: 'Say it shorter' },
              { action: 'remove', message_index: 3, text: '' },
            ],
          },
        ],
      },
      []
    );
    expect(sheet).toContain('## What a person suggested');
    expect(sheet).toContain('> Say it shorter');
    expect(sheet).toContain('Remove this message.');
  });
});

describe('what may leave ConvoReal', () => {
  const production = {
    name: 'p',
    provenance: 'production',
    accountIds: ['acc-1'],
    threads: [{ ...dataset.threads[0] }],
  };
  const clearance: Clearance = {
    approvedBy: 'Owner',
    approvedOn: '2026-12-20',
    pricingCheckedOn: '2026-12-20',
    accountIds: ['acc-1'],
    openAiDataSharingOff: true,
    clientTermsAllowOpenAi: true,
    processingOutsideIndiaAccepted: true,
    transcriptsReadForPersonalDetails: true,
  };

  it('[CNV-017] blocks production threads until every check is confirmed', () => {
    const real = parseDataset(production);
    expect(openAiBlockers(dataset, null, NOW)).toEqual([]);
    expect(openAiBlockers(real, clearance, NOW)).toEqual([]);
    expect(openAiBlockers(real, null, NOW)).toHaveLength(1);
    expect(openAiBlockers(real, {}, NOW)).toHaveLength(8);
    for (const change of [
      { openAiDataSharingOff: false },
      { clientTermsAllowOpenAi: false },
      { processingOutsideIndiaAccepted: false },
      { transcriptsReadForPersonalDetails: false },
      { approvedOn: '2026-10-01' },
      { pricingCheckedOn: '2027-01-01' },
      { accountIds: ['other'] },
      { approvedBy: ' ' },
    ]) {
      expect(
        openAiBlockers(real, { ...clearance, ...change }, NOW)
      ).toHaveLength(1);
    }
  });

  it('refuses a dataset with contact details, no label or no named account', () => {
    const [thread] = production.threads;
    const withThread = (over: object) => ({
      ...production,
      threads: [{ ...thread, ...over }],
    });
    expect(() =>
      parseDataset(
        withThread({
          transcript: [
            { sender: 'customer', kind: 'text', text: 'call +91 90000 00000' },
          ],
        })
      )
    ).toThrow(/phone number/);
    expect(() => parseDataset(withThread({ label: null }))).toThrow(/label/);
    expect(() => parseDataset({ ...production, accountIds: [] })).toThrow(
      /accounts/
    );
    expect(() =>
      parseDataset({ ...production, provenance: undefined })
    ).toThrow(/provenance/);
  });

  it('masks names, links and contact details but keeps the kind of link', () => {
    expect(
      maskForTrial(
        'Hi ravi, Ravindra shared https://x.in/?property_id=9&t=abc and https://x.in/s/tok. Mail a@b.in',
        ['Ravi Kumar']
      )
    ).toBe(
      'Hi [name], Ravindra shared https://link.example/?property_id=masked and https://link.example/ Mail [email]'
    );
  });

  it('[CNV-017] exports only the named account, balanced between labels', async () => {
    const filters: [string, unknown][] = [];
    const db = {
      from: (table: string) => {
        let label: unknown;
        const query = {
          select: () => query,
          order: () => query,
          eq: (column: string, value: unknown) => {
            filters.push([`${table}.${column}`, value]);
            if (column === 'admin_verdict') label = value;
            return query;
          },
          limit: () => query,
          then: (done: (v: unknown) => void) =>
            done({
              error: null,
              data:
                table === 'profiles'
                  ? [{ full_name: 'Asha Rao' }]
                  : Array.from(
                      { length: label === 'good' ? 2 : 9 },
                      (_, i) => ({
                        id: `${label}-${i}`,
                        transcript: [
                          {
                            sender: 'bot',
                            kind: 'text',
                            text: 'Asha and Meera',
                          },
                        ],
                        rule_violations: [],
                        admin_verdict: label,
                        admin_feedback: [
                          {
                            action: 'change',
                            message_index: 0,
                            text: 'Hi Meera',
                          },
                        ],
                        reviewed_at: '2026-12-01T00:00:00Z',
                        contacts: { name: 'Meera', created_at: null },
                      })
                    ),
            }),
        };
        return query;
      },
    };
    const out = await exportLabelledReviews(db as never, 'acc-1', 8);
    expect(out.threads.map((t) => t.label)).toEqual([
      ...Array(2).fill('good'),
      ...Array(6).fill('bad'),
    ]);
    expect(out.threads[0].transcript[0].text).toBe('[name] and [name]');
    expect(out.threads[0].feedback?.[0].text).toBe('Hi [name]');
    expect(filters.filter(([column]) => column.endsWith('account_id'))).toEqual(
      [
        ['bot_thread_reviews.account_id', 'acc-1'],
        ['bot_thread_reviews.account_id', 'acc-1'],
        ['profiles.account_id', 'acc-1'],
      ]
    );
    expect(parseDataset(out).provenance).toBe('production');
  });

  it('has a balanced synthetic set whose good threads break no rule', () => {
    const good = dataset.threads.filter((t) => t.label === 'good');
    expect(good).toHaveLength(dataset.threads.length / 2);
    for (const thread of good) {
      expect(checkTranscript(thread.transcript, thread)).toEqual([]);
    }
  });

  it('[CNV-017] is imported by nothing but its own script', () => {
    const importers = readdirSync('src', { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.includes('judge-trial/'))
      .filter((file) =>
        /ai\/judge-trial|api\.openai\.com/.test(
          readFileSync(join('src', file), 'utf8')
        )
      );
    expect(importers).toEqual(['scripts/judge-trial.ts']);
  });
});
