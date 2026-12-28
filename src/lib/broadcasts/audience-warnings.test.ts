import { describe, expect, it } from 'vitest';
import {
  audienceWarningLines,
  hasAudienceWarnings,
  projectNamedIn,
} from './audience-warnings';

describe('audience warnings', () => {
  it('[BRC-005] says nothing when there is nothing to warn about', () => {
    const none = { limited: 0, missedLast: 0, alreadySent: null };
    expect(audienceWarningLines(none)).toEqual([]);
    expect(hasAudienceWarnings(none)).toBe(false);
    expect(hasAudienceWarnings({ ...none, limited: 1 })).toBe(true);
  });

  it('[BRC-005] finds the project a message names, as whole words, longest first', () => {
    const projects = [null, 'Park', 'Meridian', 'Meridian Park', 'Lake'];
    expect(
      projectNamedIn('Visits at MERIDIAN  Park, open Sunday', projects)
    ).toBe('Meridian Park');
    expect(projectNamedIn('Lakeview visits are open', projects)).toBeNull();
    expect(projectNamedIn('', projects)).toBeNull();
  });
});
