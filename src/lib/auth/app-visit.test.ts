// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_VISIT_SOURCE, isAppVisit } from './app-visit';

const HOUR = 60 * 60 * 1000;

function visit(path: string) {
  window.history.replaceState(null, '', path);
}

describe('isAppVisit [ACC-016]', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T06:00:00Z'));
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    visit('/');
  });

  it('recognises the link the mobile login opens', () => {
    visit(`/signup?utm_source=${APP_VISIT_SOURCE}&utm_medium=login`);
    expect(isAppVisit()).toBe(true);
  });

  it('leaves an ordinary or otherwise tagged visit alone', () => {
    visit('/signup');
    expect(isAppVisit()).toBe(false);
    visit('/signup?utm_source=showcase');
    expect(isAppVisit()).toBe(false);
  });

  it('still knows the visit once the tag has left the address', () => {
    visit(`/signup?utm_source=${APP_VISIT_SOURCE}`);
    isAppVisit();
    visit('/signup');
    expect(isAppVisit()).toBe(true);
  });

  it('forgets the visit after a day', () => {
    visit(`/signup?utm_source=${APP_VISIT_SOURCE}`);
    isAppVisit();
    visit('/signup');
    vi.advanceTimersByTime(23 * HOUR);
    expect(isAppVisit()).toBe(true);
    vi.advanceTimersByTime(HOUR);
    expect(isAppVisit()).toBe(false);
  });

  it('works from the tag alone when site data is blocked', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('Access is denied for this document');
    });
    visit(`/signup?utm_source=${APP_VISIT_SOURCE}`);
    expect(isAppVisit()).toBe(true);
    visit('/signup');
    expect(isAppVisit()).toBe(false);
  });
});
