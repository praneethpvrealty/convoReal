import { beforeEach, describe, expect, it, vi } from 'vitest';

const { embedText, generateJson } = vi.hoisted(() => ({
  embedText: vi.fn(),
  generateJson: vi.fn(),
}));

vi.mock('@/lib/ai/gemini', () => ({ embedText, generateJson }));

import { answerQuestion } from './engine';

const card = {
  id: '33333333-3333-4333-8333-333333333333',
  type: 'create_event' as const,
  title: 'Add to calendar',
  description: 'Site visit with Ramesh',
  confirmLabel: 'Save',
  fields: [{ label: 'What', value: 'Site visit with Ramesh' }],
};
const meter = { used: 1, limit: 20, remaining: 19, resetsOn: '2027-01-01' };

function ask(
  message: string,
  overrides: Partial<Parameters<typeof answerQuestion>[0]> = {}
) {
  return answerQuestion({
    audience: 'agent',
    message,
    pathname: '/dashboard',
    history: [],
    accountId: 'account-1',
    platform: 'web',
    canExecuteActions: true,
    ...overrides,
  });
}

beforeEach(() => {
  embedText.mockReset();
  generateJson.mockReset();
});

describe('Helper commands in the engine', () => {
  it.each(['web', 'mobile'] as const)(
    '[CPL-008] returns confirm cards for a spoken instruction on %s',
    async (platform) => {
      const commandExecutor = vi.fn().mockResolvedValue({
        reply: 'Check this before I save it.',
        actions: [card],
        meter,
      });
      const answer = await ask('Site visit with Ramesh tomorrow at 5 pm', {
        platform,
        commandExecutor,
      });
      expect(commandExecutor).toHaveBeenCalledWith(
        'schedule',
        'Site visit with Ramesh tomorrow at 5 pm'
      );
      expect(answer.actions).toEqual([card]);
      expect(answer.commandMeter).toEqual(meter);
      expect(answer.tourId).toBeUndefined();
      expect(embedText).not.toHaveBeenCalled();
      expect(generateJson).not.toHaveBeenCalled();
    }
  );

  it('[CPL-008] never runs a command for a client that did not ask for them', async () => {
    embedText.mockRejectedValue(new Error('offline'));
    generateJson.mockResolvedValue(
      JSON.stringify({ reply: 'Open Calendar and tap Add.' })
    );
    const answer = await ask('Remind me to call Ramesh tomorrow at 10 am');
    expect(answer.actions).toBeUndefined();
    expect(answer.commandMeter).toBeUndefined();
  });

  it('[CPL-006] still starts the tour for a how-to question', async () => {
    const commandExecutor = vi.fn();
    const answer = await ask('How do I schedule a site visit?', {
      commandExecutor,
    });
    expect(answer.tourId).toBe('schedule-visit');
    expect(commandExecutor).not.toHaveBeenCalled();
  });

  it('[CPL-011] tells a view-only member instead of preparing a card', async () => {
    const commandExecutor = vi.fn();
    const answer = await ask('Remind me to call Ramesh tomorrow at 10 am', {
      canExecuteActions: false,
      commandExecutor,
    });
    expect(answer.reply).toContain('view-only');
    expect(answer.actions).toBeUndefined();
    expect(commandExecutor).not.toHaveBeenCalled();
  });
});
