import { describe, expect, it } from 'vitest';
import {
  summarizeCommandMetrics,
  type CommandSummaryRow,
} from './command-metrics';

const row = (overrides: Partial<CommandSummaryRow>): CommandSummaryRow => ({
  command_type: 'create_event',
  platform: 'web',
  via_voice: false,
  requests: 0,
  metered: 0,
  cards: 0,
  confirmed: 0,
  cancelled: 0,
  undone: 0,
  open: 0,
  users: 0,
  accounts: 0,
  ...overrides,
});

describe('Helper command metrics [CPL-018]', () => {
  it('[CPL-018] totals cards and outcomes, and shares by voice and mobile', () => {
    const metrics = summarizeCommandMetrics(
      [
        row({ requests: 6, cards: 6, confirmed: 4, cancelled: 1 }),
        row({
          command_type: 'update_property',
          platform: 'mobile',
          via_voice: true,
          requests: 4,
          cards: 3,
          confirmed: 2,
          cancelled: 1,
          undone: 1,
        }),
        row({ command_type: 'update', via_voice: true, requests: 2 }),
      ],
      []
    );
    expect(metrics).toMatchObject({
      requests: 12,
      cards: 9,
      confirmed: 6,
      cancelled: 2,
      undone: 1,
      confirmRate: 75,
      voiceShare: 50,
      mobileShare: 33,
    });
    expect(metrics.byType.map((entry) => entry.type)).toEqual([
      'create_event',
      'update_property',
    ]);
  });

  it('[CPL-018] counts an instruction once however many cards it made', () => {
    const metrics = summarizeCommandMetrics(
      [
        row({ via_voice: true, requests: 1, cards: 3, confirmed: 3 }),
        row({ requests: 1, cards: 1, confirmed: 1 }),
      ],
      []
    );
    expect(metrics).toMatchObject({ requests: 2, cards: 4, voiceShare: 50 });
  });

  it('[CPL-018] counts spoken commands per language with the unclear ones', () => {
    const metrics = summarizeCommandMetrics(
      [],
      [
        {
          language: 'hi',
          platform: 'mobile',
          clarity: 'clear',
          transcripts: 5,
          auto_sent: 5,
          users: 2,
        },
        {
          language: 'hi',
          platform: 'web',
          clarity: 'unclear',
          transcripts: 2,
          auto_sent: 0,
          users: 1,
        },
        {
          language: 'kn',
          platform: 'mobile',
          clarity: 'clear',
          transcripts: 3,
          auto_sent: 3,
          users: 1,
        },
      ]
    );
    expect(metrics.byLanguage).toEqual([
      { language: 'hi', transcripts: 7, unclear: 2 },
      { language: 'kn', transcripts: 3, unclear: 0 },
    ]);
    expect(metrics.confirmRate).toBeNull();
    expect(metrics.voiceShare).toBeNull();
  });
});
