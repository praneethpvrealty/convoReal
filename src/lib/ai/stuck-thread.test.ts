import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/ai/gemini', () => ({ generateJson: vi.fn() }));
vi.mock('@/lib/credits/burn', () => ({ burnCredits: vi.fn() }));
vi.mock('@/lib/credits/refund-burn', () => ({
  newBurnKey: vi.fn(() => 'stuck_thread_rescue:key-1'),
  refundBurn: vi.fn(async () => ({ status: 'refunded', refunded: 5 })),
}));

import { generateJson } from '@/lib/ai/gemini';
import { burnCredits } from '@/lib/credits/burn';
import { refundBurn } from '@/lib/credits/refund-burn';
import { HANDOVER_TEXT } from '@/lib/ai/lead-question';
import {
  buildStuckPrompt,
  detectStuckThread,
  parseStuckVerdict,
  rescueStuckThread,
  type ThreadMessage,
} from './stuck-thread';

const NOW = new Date('2026-12-03T10:00:00Z');

function at(minutesAgo: number): string {
  return new Date(NOW.getTime() - minutesAgo * 60_000).toISOString();
}

function msg(
  sender: ThreadMessage['sender'],
  text: string,
  minutesAgo: number
): ThreadMessage {
  return { sender, text, at: at(minutesAgo) };
}

const NO_VISITS =
  'You have no upcoming property visits or meetings scheduled with us.';

describe('[INB-056] a stuck conversation is recognised before a model is asked', () => {
  it('flags a lead who sends the same message again after the bot replied', () => {
    const history = [
      msg('customer', 'I am coming to site visit in another 1hr', 9),
      msg('bot', NO_VISITS, 8),
    ];
    expect(
      detectStuckThread(
        history,
        'I am coming to site visit in another 1 hr',
        NOW
      )
    ).toContain('lead_repeated');
  });

  it('does not flag a double send the bot has not answered yet', () => {
    const history = [
      msg('bot', 'Here are the details of the villa you asked about.', 20),
      msg('customer', 'What is the final price of this villa', 1),
    ];
    expect(
      detectStuckThread(history, 'What is the final price of this villa', NOW)
    ).toEqual([]);
  });

  it('does not flag short acknowledgements that happen to repeat', () => {
    const history = [msg('customer', 'ok', 5), msg('bot', 'Great!', 4)];
    expect(detectStuckThread(history, 'ok', NOW)).toEqual([]);
  });

  it('flags the bot sending the same reply twice to different messages', () => {
    const history = [
      msg('customer', 'when can I see it', 6),
      msg('bot', NO_VISITS, 5),
      msg('customer', 'I mean tomorrow morning', 3),
      msg('bot', NO_VISITS, 2),
    ];
    expect(detectStuckThread(history, 'hello', NOW)).toEqual(['bot_repeated']);
  });

  it.each([
    'I already told you my budget',
    'That is not what I asked',
    'Please answer my question',
    'Is anyone there',
    'how many times should I ask',
    'Are you a bot',
    'nobody is responding',
    'still waiting',
    'price???',
  ])('flags frustration in "%s"', (text) => {
    const history = [msg('bot', 'How can I help you today?', 5)];
    expect(detectStuckThread(history, text, NOW)).toContain('frustration');
  });

  it('flags a promised handover nobody picked up while the lead keeps writing', () => {
    const history = [
      msg('customer', 'is the khata A or B', 40),
      msg('bot', HANDOVER_TEXT, 39),
    ];
    expect(
      detectStuckThread(history, 'I need this before evening', NOW)
    ).toEqual(['handover_unanswered']);
  });

  it('gives a fresh handover ten minutes before calling it unanswered', () => {
    const history = [
      msg('customer', 'is the khata A or B', 4),
      msg('bot', HANDOVER_TEXT, 3),
      msg('customer', 'ok thanks', 2),
    ];
    expect(detectStuckThread(history, 'will wait', NOW)).toEqual([]);
  });

  it('stays out of a thread a person on the team is already answering', () => {
    const history = [
      msg('customer', 'I am coming to site visit in another 1hr', 9),
      msg('bot', NO_VISITS, 8),
      msg('agent', 'Sure sir, I will be at the gate.', 7),
    ];
    expect(
      detectStuckThread(
        history,
        'I am coming to site visit in another 1hr, is anyone there',
        NOW
      )
    ).toEqual([]);
  });

  it('leaves an ordinary new question alone', () => {
    const history = [
      msg('customer', 'what is the price', 6),
      msg('bot', 'The asking price is ₹1.2 Cr.', 5),
    ];
    expect(
      detectStuckThread(history, 'Is a bank loan possible on this', NOW)
    ).toEqual([]);
  });
});

describe('[INB-056] the model verdict is validated before anything is sent', () => {
  const good = {
    gravity: 'high',
    action: 'handover',
    reply:
      'Understood, you are reaching the site in about an hour. I have alerted the agent to meet you there.',
    agent_note: 'Lead arrives at the site in an hour with no visit on file.',
  };

  it('accepts a well-formed verdict', () => {
    expect(parseStuckVerdict(JSON.stringify(good), [])).toEqual({
      gravity: 'high',
      action: 'handover',
      reply: good.reply,
      agentNote: good.agent_note,
    });
  });

  it.each([
    ['not json', 'nope'],
    ['an unknown gravity', JSON.stringify({ ...good, gravity: 'severe' })],
    ['an unknown action', JSON.stringify({ ...good, action: 'ignore' })],
    ['an empty reply', JSON.stringify({ ...good, reply: '  ' })],
    ['an overlong reply', JSON.stringify({ ...good, reply: 'a '.repeat(400) })],
    ['an array', JSON.stringify([good])],
  ])('rejects %s', (_label, raw) => {
    expect(parseStuckVerdict(raw, [])).toBeNull();
  });

  it('rejects a reply that repeats one the bot already sent', () => {
    expect(
      parseStuckVerdict(JSON.stringify({ ...good, reply: NO_VISITS }), [
        NO_VISITS,
      ])
    ).toBeNull();
  });

  it('gives the model the reasons, the facts, the transcript and the IST clock', () => {
    const prompt = buildStuckPrompt({
      history: [
        msg('customer', 'I am coming to site visit in another 1hr', 9),
        msg('bot', NO_VISITS, 8),
      ],
      currentText: 'I am coming in 1 hr, is anyone there',
      reasons: ['lead_repeated', 'frustration'],
      propertyContexts: ['Title: Lake View Villa'],
      appointments: [],
      now: NOW,
    });
    expect(prompt).toContain('3:30 pm');
    expect(prompt).toContain('sent the same message again');
    expect(prompt).toContain('Listing 1:\nTitle: Lake View Villa');
    expect(prompt).toContain('None on file.');
    expect(prompt).toContain(`Us: ${NO_VISITS}`);
    expect(prompt).toContain('Lead: I am coming to site visit in another 1hr');
  });
});

describe('[INB-056] the rescue is charged once and refunded when it produces nothing', () => {
  const input = {
    history: [msg('bot', NO_VISITS, 8)],
    currentText: 'is anyone there',
    reasons: ['frustration' as const],
    propertyContexts: [],
    appointments: [],
    now: NOW,
  };

  beforeEach(() => {
    vi.mocked(generateJson).mockReset();
    vi.mocked(burnCredits).mockReset();
    vi.mocked(refundBurn).mockClear();
    vi.mocked(burnCredits).mockResolvedValue({
      success: true,
      balanceAfter: 95,
      deficit: 0,
    });
  });

  it('burns the listed price and returns the verdict', async () => {
    vi.mocked(generateJson).mockResolvedValue(
      JSON.stringify({
        gravity: 'medium',
        action: 'handover',
        reply: 'Sorry for the wait. I have alerted the agent to reply to you.',
        agent_note: 'Lead feels ignored.',
      })
    );
    const result = await rescueStuckThread('acc-1', input);
    expect(result.status).toBe('ok');
    expect(burnCredits).toHaveBeenCalledWith(
      'acc-1',
      'stuck_thread_rescue',
      5,
      {
        hardBlock: false,
        retryKey: 'stuck_thread_rescue:key-1',
      }
    );
    expect(refundBurn).not.toHaveBeenCalled();
  });

  it('skips the model and returns what it took when the account is short of credits', async () => {
    vi.mocked(burnCredits).mockResolvedValue({
      success: true,
      balanceAfter: 0,
      deficit: 3,
    });
    expect(await rescueStuckThread('acc-1', input)).toEqual({
      status: 'no_credits',
    });
    expect(generateJson).not.toHaveBeenCalled();
    expect(refundBurn).toHaveBeenCalledWith(
      'acc-1',
      'stuck_thread_rescue',
      'stuck_thread_rescue:key-1'
    );
  });

  it('reverses a burn whose outcome is unknown', async () => {
    vi.mocked(burnCredits).mockRejectedValue(new Error('fetch timeout'));
    expect(await rescueStuckThread('acc-1', input)).toEqual({
      status: 'no_credits',
    });
    expect(generateJson).not.toHaveBeenCalled();
    expect(refundBurn).toHaveBeenCalledWith(
      'acc-1',
      'stuck_thread_rescue',
      'stuck_thread_rescue:key-1'
    );
  });

  it('refunds when the model fails', async () => {
    vi.mocked(generateJson).mockRejectedValue(new Error('503'));
    expect(await rescueStuckThread('acc-1', input)).toEqual({
      status: 'failed',
    });
    expect(refundBurn).toHaveBeenCalledTimes(1);
  });

  it('refunds when the model returns an unusable verdict', async () => {
    vi.mocked(generateJson).mockResolvedValue('{"gravity":"high"}');
    expect(await rescueStuckThread('acc-1', input)).toEqual({
      status: 'failed',
    });
    expect(refundBurn).toHaveBeenCalledTimes(1);
  });
});
