import { describe, expect, it } from 'vitest';

import {
  OCCASIONS,
  daysUntil,
  newYearOf,
  nextOccurrence,
  occasionById,
  occasionFromText,
  occasionHeadline,
  upcomingOccasions,
} from './occasions';

describe('occasions catalog', () => {
  it('keeps ids unique', () => {
    const ids = OCCASIONS.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every occasion either a recurring day or dated years', () => {
    for (const occasion of OCCASIONS) {
      expect(
        Boolean(occasion.monthDay) ||
          Object.keys(occasion.dates ?? {}).length > 0,
        occasion.id
      ).toBe(true);
    }
  });

  it('looks up occasions by id', () => {
    expect(occasionById('diwali')?.label).toBe('Diwali');
    expect(occasionById('nope')).toBeUndefined();
  });
});

describe('nextOccurrence', () => {
  it('returns the same day when the occasion is today', () => {
    const independence = occasionById('independence_day')!;
    const date = nextOccurrence(independence, new Date(2026, 7, 15, 18, 30));
    expect(date).toEqual(new Date(2026, 7, 15));
  });

  it('rolls a passed fixed date into the next year', () => {
    const newYear = occasionById('new_year')!;
    expect(nextOccurrence(newYear, new Date(2026, 11, 26))).toEqual(
      new Date(2027, 0, 1)
    );
  });

  it('picks the earliest future dated year for lunar festivals', () => {
    const ganesh = occasionById('ganesh_chaturthi')!;
    expect(nextOccurrence(ganesh, new Date(2026, 7, 15))).toEqual(
      new Date(2026, 8, 14)
    );
    expect(nextOccurrence(ganesh, new Date(2026, 9, 1))).toEqual(
      new Date(2027, 8, 4)
    );
  });

  it('returns null when no dated year remains', () => {
    const dussehra = occasionById('dussehra')!;
    expect(nextOccurrence(dussehra, new Date(2030, 0, 1))).toBeNull();
  });
});

describe('occasionFromText', () => {
  it('[BRC-008] finds each occasion by its own name', () => {
    for (const occasion of OCCASIONS) {
      expect(occasionFromText(`a ${occasion.label} card`)?.id).toBe(
        occasion.id
      );
    }
  });

  it.each([
    ['Deepavali wishes', 'diwali'],
    ['a rakhi card', 'raksha_bandhan'],
    ['Eid Mubarak to all clients', 'eid_al_fitr'],
    ['Xmas and New Year card', 'christmas'],
    ['Tamil New Year card', undefined],
    ['a card for the villa', undefined],
  ])('[BRC-008] reads "%s"', (text, id) => {
    expect(occasionFromText(text)?.id).toBe(id);
  });
});

describe('occasionHeadline', () => {
  it('[BRC-008] welcomes the coming year by the date in India', () => {
    expect(newYearOf(new Date('2026-12-31T07:00:00Z'))).toBe(2027);
    expect(newYearOf(new Date('2026-12-31T19:00:00Z'))).toBe(2027);
    expect(newYearOf(new Date('2027-01-02T07:00:00Z'))).toBe(2027);
    expect(occasionHeadline('New Year', new Date('2026-12-31T07:00:00Z'))).toBe(
      'Happy New Year 2027'
    );
  });

  it('[BRC-008] says each occasion the way people say it', () => {
    const now = new Date('2026-10-01T07:00:00Z');
    expect(occasionHeadline('Diwali', now)).toBe('Happy Diwali');
    expect(occasionHeadline('Christmas', now)).toBe('Merry Christmas');
    expect(occasionHeadline('Eid al-Fitr', now)).toBe('Eid Mubarak');
    expect(occasionHeadline('Birthday', now)).toBe('Happy Birthday');
    expect(occasionHeadline('Our 10th Anniversary', now)).toBe(
      'Our 10th Anniversary'
    );
  });
});

describe('upcomingOccasions', () => {
  it('sorts by date and respects the horizon', () => {
    const upcoming = upcomingOccasions(new Date(2026, 7, 16), 60);
    const ids = upcoming.map((u) => u.occasion.id);
    expect(ids).toEqual(['onam', 'raksha_bandhan', 'ganesh_chaturthi']);
    const times = upcoming.map((u) => u.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('includes fixed-date occasions across a year boundary', () => {
    const ids = upcomingOccasions(new Date(2026, 11, 20), 40).map(
      (u) => u.occasion.id
    );
    expect(ids).toEqual([
      'christmas',
      'new_year',
      'makar_sankranti',
      'republic_day',
    ]);
  });
});

describe('daysUntil', () => {
  it('counts whole days ignoring time of day', () => {
    expect(
      daysUntil(new Date(2026, 8, 14), new Date(2026, 7, 15, 23, 59))
    ).toBe(30);
    expect(daysUntil(new Date(2026, 7, 15), new Date(2026, 7, 15, 9))).toBe(0);
  });
});
