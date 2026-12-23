import { format } from 'date-fns';

const FOLLOW_UP_CALL_TIME = '11:00';
const CLOCK_TIME = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i;

/** The call's start in IST: the time the client named, else 11 AM. */
export function followUpCallStart(due: Date, text: string): Date {
  const named = text.match(CLOCK_TIME);
  const hour = named
    ? (Number(named[1]) % 12) + (named[3].toLowerCase() === 'pm' ? 12 : 0)
    : null;
  const time =
    named && Number(named[1]) <= 12 && Number(named[2] ?? 0) < 60
      ? `${String(hour).padStart(2, '0')}:${named[2] ?? '00'}`
      : FOLLOW_UP_CALL_TIME;
  return new Date(`${format(due, 'yyyy-MM-dd')}T${time}:00+05:30`);
}
