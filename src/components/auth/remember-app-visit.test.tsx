// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isAppVisit } from '@/lib/auth/app-visit';
import { RememberAppVisit } from './remember-app-visit';

function goTo(path: string) {
  window.history.replaceState(null, '', path);
}

describe('RememberAppVisit [ACC-016]', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    goTo('/');
  });

  it('carries a Help Centre visit from the app through to sign-up', () => {
    goTo('/help?utm_source=mobile_app&utm_medium=help');
    render(<RememberAppVisit />);
    goTo('/signup');
    expect(isAppVisit()).toBe(true);
  });

  it('leaves a Help Centre visit from the web alone', () => {
    goTo('/help');
    render(<RememberAppVisit />);
    goTo('/signup');
    expect(isAppVisit()).toBe(false);
  });
});
