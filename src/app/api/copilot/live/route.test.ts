import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveEvent } from '@/lib/copilot/live/protocol';

const state = vi.hoisted(() => ({ save: vi.fn(), turn: vi.fn() }));
const result = { title: 'Buyers', groups: [], notes: [] };

vi.mock('@/lib/auth/account', () => ({
  getCurrentAccount: async () => ({
    accountId: 'a1',
    userId: 'u1',
    activeUiLanguage: 'en',
  }),
  toErrorResponse: (err: Error) =>
    Response.json({ error: err.message }, { status: 500 }),
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: {},
}));
vi.mock('@/lib/ai/gemini-keys', () => ({ hasGeminiKey: async () => true }));
vi.mock('@/lib/copilot/events', () => ({ logCopilotEvent: vi.fn() }));
vi.mock('@/lib/copilot/entity-search', () => ({
  resolveMessageEntityReferences: async () => [],
}));
vi.mock('@/lib/copilot/live/agent', () => ({
  isLiveDelegated: () => false,
  runLiveTurn: async (input: { emit: (event: LiveEvent) => void }) => {
    state.turn(input);
    const { emit } = input;
    emit({ type: 'result', result });
    emit({ type: 'done' });
  },
}));
vi.mock('@/lib/copilot/live/saved-results', () => ({
  saveLiveResult: state.save,
}));

import { POST } from './route';

const ask = (extra: Record<string, unknown> = {}) =>
  POST(
    new NextRequest('https://app.test/api/copilot/live', {
      method: 'POST',
      body: JSON.stringify({
        message: 'Show my buyers',
        pathname: '/',
        ...extra,
      }),
    })
  );

beforeEach(() => {
  state.save.mockReset().mockResolvedValue(undefined);
  state.turn.mockReset();
});

describe('/api/copilot/live', () => {
  it('[CPL-051] shows a result only once it is saved, so Clear history cannot miss it', async () => {
    let saved = () => {};
    state.save.mockReturnValue(
      new Promise<void>((resolve) => (saved = resolve))
    );
    const reader = (await ask()).body!.getReader();
    const first = reader.read();
    const early = await Promise.race([
      first,
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 20)),
    ]);
    expect(early).toBe('waiting');

    saved();
    const event = JSON.parse(new TextDecoder().decode((await first).value));
    expect(event).toMatchObject({ type: 'result', result });
    expect(state.save).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'a1', userId: 'u1' }),
      { id: event.id, at: event.at, task: 'Show my buyers', result }
    );
  });

  it('[CPL-051] still shows a result that could not be saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.save.mockRejectedValue(new Error('down'));
    const lines = (await (await ask()).text()).trim().split('\n');
    expect(lines.map((line) => JSON.parse(line).type)).toEqual([
      'result',
      'done',
    ]);
  });

  it('[CPL-058] shows a drafted change in Live only to an app that says it can', async () => {
    await (await ask()).text();
    await (await ask({ cards: ['command'] })).text();
    await (await ask({ cards: 'command' })).text();
    expect(state.turn.mock.calls.map(([input]) => input.commandCard)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('[CPL-059] drafts a note card only for an app that says it can show one', async () => {
    await (await ask()).text();
    await (await ask({ cards: ['command', 'note'] })).text();
    await (await ask({ cards: 'note' })).text();
    expect(state.turn.mock.calls.map(([input]) => input.noteCard)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it('[CPL-058] passes on the waiting draft only when it is an id', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    await (await ask({ draft: id })).text();
    await (await ask({ draft: 'a1; drop' })).text();
    await (await ask({ draft: { id } })).text();
    expect(state.turn.mock.calls.map(([input]) => input.draft)).toEqual([
      id,
      undefined,
      undefined,
    ]);
  });
});
