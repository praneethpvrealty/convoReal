export interface CommandSummaryRow {
  command_type: string;
  platform: string;
  via_voice: boolean;
  requests: number;
  metered: number;
  cards: number;
  confirmed: number;
  cancelled: number;
  undone: number;
  open: number;
  users: number;
  accounts: number;
}

export interface VoiceSummaryRow {
  language: string;
  platform: string;
  clarity: string;
  transcripts: number;
  auto_sent: number;
  users: number;
}

export interface CommandTypeTotal {
  type: string;
  cards: number;
  confirmed: number;
  cancelled: number;
  undone: number;
}

export interface CommandMetrics {
  requests: number;
  cards: number;
  confirmed: number;
  cancelled: number;
  undone: number;
  confirmRate: number | null;
  voiceShare: number | null;
  mobileShare: number | null;
  byType: CommandTypeTotal[];
  byLanguage: { language: string; transcripts: number; unclear: number }[];
}

const TYPE_ORDER = [
  'create_event',
  'create_task',
  'update_property',
  'update_contact',
  'create_property',
  'create_contact',
];

const share = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 100) : null;

const num = (value: unknown) => Number(value ?? 0) || 0;

export function summarizeCommandMetrics(
  commands: CommandSummaryRow[],
  voice: VoiceSummaryRow[]
): CommandMetrics {
  const total = (pick: (row: CommandSummaryRow) => number) =>
    commands.reduce((sum, row) => sum + num(pick(row)), 0);
  const requests = total((row) => row.requests);
  const cards = total((row) => row.cards);
  const confirmed = total((row) => row.confirmed);
  const decided = confirmed + total((row) => row.cancelled);

  const types = new Map<string, CommandTypeTotal>();
  for (const row of commands) {
    if (!num(row.cards)) continue;
    const entry = types.get(row.command_type) ?? {
      type: row.command_type,
      cards: 0,
      confirmed: 0,
      cancelled: 0,
      undone: 0,
    };
    entry.cards += num(row.cards);
    entry.confirmed += num(row.confirmed);
    entry.cancelled += num(row.cancelled);
    entry.undone += num(row.undone);
    types.set(row.command_type, entry);
  }
  const rank = (type: string) => {
    const index = TYPE_ORDER.indexOf(type);
    return index === -1 ? TYPE_ORDER.length : index;
  };

  const languages = new Map<string, { transcripts: number; unclear: number }>();
  for (const row of voice) {
    const entry = languages.get(row.language) ?? { transcripts: 0, unclear: 0 };
    entry.transcripts += num(row.transcripts);
    if (row.clarity === 'unclear') entry.unclear += num(row.transcripts);
    languages.set(row.language, entry);
  }

  return {
    requests,
    cards,
    confirmed,
    cancelled: total((row) => row.cancelled),
    undone: total((row) => row.undone),
    confirmRate: share(confirmed, decided),
    voiceShare: share(
      total((row) => (row.via_voice ? row.requests : 0)),
      requests
    ),
    mobileShare: share(
      total((row) => (row.platform === 'mobile' ? row.requests : 0)),
      requests
    ),
    byType: [...types.values()].sort(
      (a, b) => rank(a.type) - rank(b.type) || b.cards - a.cards
    ),
    byLanguage: [...languages.entries()]
      .map(([language, entry]) => ({ language, ...entry }))
      .sort((a, b) => b.transcripts - a.transcripts),
  };
}
