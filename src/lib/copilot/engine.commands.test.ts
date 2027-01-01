import { beforeEach, describe, expect, it, vi } from 'vitest';

const { embedText, generateJson } = vi.hoisted(() => ({
  embedText: vi.fn(),
  generateJson: vi.fn(),
}));

vi.mock('@/lib/ai/gemini', () => ({ embedText, generateJson }));

import { SCHEDULE_TIME_REPLY } from './commands';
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
        'Site visit with Ramesh tomorrow at 5 pm',
        []
      );
      expect(answer.actions).toEqual([card]);
      expect(answer.commandMeter).toEqual(meter);
      expect(answer.tourId).toBeUndefined();
      expect(embedText).not.toHaveBeenCalled();
      expect(generateJson).not.toHaveBeenCalled();
    }
  );

  it.each(['web', 'mobile'] as const)(
    '[CPL-023] asks for the day and time on %s and spends nothing',
    async (platform) => {
      const commandExecutor = vi.fn();
      const answer = await ask(
        'Add a calendar event for following up with Varun Somani regarding a property opposite to Mini Forest in JP Nagar.',
        { platform, commandExecutor }
      );
      expect(answer.reply).toBe(SCHEDULE_TIME_REPLY);
      expect(answer.tourId).toBeUndefined();
      expect(commandExecutor).not.toHaveBeenCalled();
      expect(embedText).not.toHaveBeenCalled();
      expect(generateJson).not.toHaveBeenCalled();
    }
  );

  it('[CPL-023] prepares the card once the member answers with a time', async () => {
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: 'Check this before I save it.',
      actions: [card],
      meter,
    });
    const answer = await ask('Tomorrow at 5 pm', {
      commandExecutor,
      history: [
        { role: 'user', text: 'Schedule a follow-up with Varun Somani' },
        { role: 'assistant', text: SCHEDULE_TIME_REPLY },
      ],
    });
    expect(commandExecutor).toHaveBeenCalledWith(
      'schedule',
      'Schedule a follow-up with Varun Somani Tomorrow at 5 pm',
      []
    );
    expect(answer.actions).toEqual([card]);
  });

  it('[CPL-023] prepares the card when the answer is a spoken date', async () => {
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: 'Check this before I save it.',
      actions: [card],
      meter,
    });
    const instruction =
      'schedule a meeting with Mr Mohan Rao regarding his joint venture property in Mysore road';
    const answer = await ask('Schedule on Jan 4th 11:00 a.m.', {
      commandExecutor,
      history: [
        { role: 'user', text: instruction },
        { role: 'assistant', text: SCHEDULE_TIME_REPLY },
      ],
    });
    expect(commandExecutor).toHaveBeenCalledWith(
      'schedule',
      `${instruction} Schedule on Jan 4th 11:00 a.m.`,
      []
    );
    expect(answer.actions).toEqual([card]);
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('[CPL-023] tells a view-only member instead of asking for a time', async () => {
    const answer = await ask('Schedule a follow-up with Varun Somani', {
      commandExecutor: vi.fn(),
      canExecuteActions: false,
    });
    expect(answer.reply).toContain('view-only');
  });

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

  it('[CPL-013] hands a named record and its update to the executor', async () => {
    const listing = {
      kind: 'property' as const,
      id: '11111111-1111-4111-8111-111111111111',
      label: 'PROP-1018',
    };
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: 'Check this before I save it.',
      actions: [{ ...card, type: 'update_property' as const }],
      meter,
    });
    const answer = await ask('Change the price to 1.75 crore', {
      entities: [listing],
      commandExecutor,
    });
    expect(commandExecutor).toHaveBeenCalledWith(
      'update',
      'Change the price to 1.75 crore',
      [listing]
    );
    expect(answer.actions?.[0].type).toBe('update_property');
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('[CPL-013] tells a view-only member an update needs an agent', async () => {
    const commandExecutor = vi.fn();
    const answer = await ask('Mark PROP-1018 as sold', {
      canExecuteActions: false,
      commandExecutor,
    });
    expect(answer.reply).toContain('can change this');
    expect(commandExecutor).not.toHaveBeenCalled();
  });

  it('[CPL-016] hands an add instruction to the executor', async () => {
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: 'Check this before I save it.',
      actions: [{ ...card, type: 'create_contact' as const }],
      meter,
    });
    const answer = await ask('Save Suresh 98450 12345', { commandExecutor });
    expect(commandExecutor).toHaveBeenCalledWith(
      'create',
      'Save Suresh 98450 12345',
      []
    );
    expect(answer.actions?.[0].type).toBe('create_contact');
  });

  it('[CPL-016] tells a view-only member an add needs an agent', async () => {
    const commandExecutor = vi.fn();
    const answer = await ask('Save Suresh 98450 12345', {
      canExecuteActions: false,
      commandExecutor,
    });
    expect(answer.reply).toContain('can add this');
    expect(commandExecutor).not.toHaveBeenCalled();
  });

  it('[CPL-014] shows record choices and spends no model call', async () => {
    const choices = [
      {
        kind: 'property' as const,
        id: 'p-1',
        label: 'HSR villa',
        subtitle: 'HSR Layout',
      },
      {
        kind: 'property' as const,
        id: 'p-2',
        label: 'HSR office',
        subtitle: 'HSR Layout',
      },
    ];
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: 'More than one of your listings matches that.',
      actions: [],
      choices,
    });
    const answer = await ask('Change the HSR property price to 2 crore', {
      commandExecutor,
    });
    expect(commandExecutor).toHaveBeenCalledWith(
      'update',
      'Change the HSR property price to 2 crore',
      []
    );
    expect(answer.choices).toEqual(choices);
    expect(answer.actions).toBeUndefined();
    expect(generateJson).not.toHaveBeenCalled();
  });

  it('[CPL-014] answers normally when the executor hands the message back', async () => {
    const commandExecutor = vi.fn().mockResolvedValue({
      reply: '',
      actions: [],
      passThrough: true,
    });
    embedText.mockResolvedValue(null);
    generateJson.mockResolvedValue(
      JSON.stringify({ reply: 'Price alerts live in Settings.' })
    );
    const answer = await ask('Set price alerts for buyers in Whitefield', {
      commandExecutor,
    });
    expect(commandExecutor).toHaveBeenCalled();
    expect(generateJson).toHaveBeenCalled();
    expect(answer.reply).toBe('Price alerts live in Settings.');
    expect(answer.choices).toBeUndefined();
  });

  it('[CPL-014] lets a view-only member ask a field question that names no record', async () => {
    const commandExecutor = vi.fn();
    embedText.mockResolvedValue(null);
    generateJson.mockResolvedValue(
      JSON.stringify({ reply: 'Prices show in lakhs and crores.' })
    );
    const answer = await ask('Change the price format to lakhs', {
      canExecuteActions: false,
      commandExecutor,
    });
    expect(commandExecutor).not.toHaveBeenCalled();
    expect(answer.reply).toBe('Prices show in lakhs and crores.');
  });

  it('[CPL-014] still tells a view-only member a named listing needs an agent', async () => {
    const commandExecutor = vi.fn();
    const answer = await ask('Mark the BTM property as sold', {
      canExecuteActions: false,
      commandExecutor,
    });
    expect(answer.reply).toContain('can change this');
    expect(commandExecutor).not.toHaveBeenCalled();
  });
});
