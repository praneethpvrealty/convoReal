// The occasions an agency is offered greetings for. Fixed-date
// occasions recur via `monthDay`; lunar-calendar festivals shift every
// year, so those carry explicit verified dates per year — a year with
// no entry simply doesn't surface in "upcoming" (the occasion stays
// selectable for a manual compose, and any occasion can be typed free-
// form as a custom one). Extend `dates` as future years are confirmed.

export interface Occasion {
  id: string;
  label: string;
  emoji: string;
  /** How the occasion is said or typed. */
  match: RegExp;
  /** The words on its card, when they are not "Happy <label>". */
  headline?: string;
  monthDay?: string;
  dates?: Record<number, string>;
}

export interface UpcomingOccasion {
  occasion: Occasion;
  date: Date;
}

export const OCCASIONS: Occasion[] = [
  {
    id: 'new_year',
    label: 'New Year',
    emoji: '🎉',
    match:
      /(?<!\b(?:tamil|telugu|kannada|malayalam|marathi|gujarati|bengali|assamese|parsi|hindu|islamic|chinese)\s)\bnew\s?year\b/i,
    monthDay: '01-01',
  },
  {
    id: 'makar_sankranti',
    label: 'Makar Sankranti / Pongal',
    emoji: '🪁',
    match: /\b(?:sankra?nthi|sankranti|pongal)\b/i,
    headline: 'Happy Makar Sankranti & Pongal',
    monthDay: '01-14',
  },
  {
    id: 'republic_day',
    label: 'Republic Day',
    emoji: '🇮🇳',
    match: /\brepublic\s+day\b/i,
    monthDay: '01-26',
  },
  {
    id: 'holi',
    label: 'Holi',
    emoji: '🎨',
    match: /\bholi\b/i,
    dates: { 2026: '2026-03-04' },
  },
  {
    id: 'ugadi',
    label: 'Ugadi / Gudi Padwa',
    emoji: '🌸',
    match: /\b(?:ugadi|yugadi|gudi\s+padwa)\b/i,
    headline: 'Happy Ugadi & Gudi Padwa',
    dates: { 2026: '2026-03-19' },
  },
  {
    id: 'eid_al_fitr',
    label: 'Eid al-Fitr',
    emoji: '🌙',
    match: /\b(?:eid|ramzan|ramadan)\b/i,
    headline: 'Eid Mubarak',
    dates: { 2026: '2026-03-20' },
  },
  {
    id: 'independence_day',
    label: 'Independence Day',
    emoji: '🇮🇳',
    match: /\bindependence\s+day\b/i,
    monthDay: '08-15',
  },
  {
    id: 'onam',
    label: 'Onam',
    emoji: '🌼',
    match: /\bonam\b/i,
    dates: { 2026: '2026-08-26', 2027: '2027-09-12' },
  },
  {
    id: 'raksha_bandhan',
    label: 'Raksha Bandhan',
    emoji: '🎀',
    match: /\b(?:raksha\s?bandhan|rakhi)\b/i,
    dates: { 2026: '2026-08-28' },
  },
  {
    id: 'ganesh_chaturthi',
    label: 'Ganesh Chaturthi',
    emoji: '🕉️',
    match: /\b(?:ganesha?|vinayaka?)\s+(?:chaturthi|chavithi|festival)\b/i,
    dates: { 2026: '2026-09-14', 2027: '2027-09-04' },
  },
  {
    id: 'dussehra',
    label: 'Dussehra',
    emoji: '🏹',
    match: /\b(?:dussehra|dussera|dasara|dasera|vijayadashami)\b/i,
    dates: { 2026: '2026-10-20' },
  },
  {
    id: 'diwali',
    label: 'Diwali',
    emoji: '🪔',
    match: /\b(?:diwali|deepavali|deepawali)\b/i,
    dates: { 2026: '2026-11-08', 2027: '2027-10-29' },
  },
  {
    id: 'christmas',
    label: 'Christmas',
    emoji: '🎄',
    match: /\b(?:christmas|x-?mas)\b/i,
    headline: 'Merry Christmas',
    monthDay: '12-25',
  },
];

export function occasionById(id: string): Occasion | undefined {
  return OCCASIONS.find((o) => o.id === id);
}

/** The occasion a sentence names; the first one when it names several. */
export function occasionFromText(text: string): Occasion | undefined {
  return OCCASIONS.map((occasion) => ({
    occasion,
    at: text.search(occasion.match),
  }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.at - b.at)[0]?.occasion;
}

/** The year a New Year greeting welcomes, by the date in India. */
export function newYearOf(now: Date): number {
  const [year, month] = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number);
  return month >= 7 ? year + 1 : year;
}

/** The exact words a card carries. A custom occasion keeps its own words. */
export function occasionHeadline(occasionLabel: string, now: Date): string {
  const label = occasionLabel.replace(/\s+/g, ' ').trim();
  const occasion = OCCASIONS.find((entry) => entry.label === label);
  const isNewYear =
    occasion?.id === 'new_year' ||
    /^(?:happy\s+)?new\s?year(?:['’]?s)?(?:\s+(?:day|eve))?$/i.test(label);
  if (isNewYear) return `Happy New Year ${newYearOf(now)}`;
  if (/^birth\s?day$/i.test(label)) return 'Happy Birthday';
  return occasion ? (occasion.headline ?? `Happy ${occasion.label}`) : label;
}

function atMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function nextOccurrence(occasion: Occasion, from: Date): Date | null {
  const start = atMidnight(from);

  if (occasion.monthDay) {
    const [m, d] = occasion.monthDay.split('-').map(Number);
    const thisYear = new Date(start.getFullYear(), m - 1, d);
    return thisYear >= start
      ? thisYear
      : new Date(start.getFullYear() + 1, m - 1, d);
  }

  const upcoming = Object.values(occasion.dates ?? {})
    .map(parseIsoDate)
    .filter((date) => date >= start)
    .sort((a, b) => a.getTime() - b.getTime());
  return upcoming[0] ?? null;
}

export function upcomingOccasions(
  from: Date,
  horizonDays = 150
): UpcomingOccasion[] {
  const start = atMidnight(from);
  const horizon = new Date(
    start.getFullYear(),
    start.getMonth(),
    start.getDate() + horizonDays
  );

  return OCCASIONS.map((occasion) => ({
    occasion,
    date: nextOccurrence(occasion, from),
  }))
    .filter(
      (entry): entry is UpcomingOccasion =>
        entry.date !== null && entry.date <= horizon
    )
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

export function daysUntil(date: Date, from: Date): number {
  const ms = atMidnight(date).getTime() - atMidnight(from).getTime();
  return Math.round(ms / 86_400_000);
}
