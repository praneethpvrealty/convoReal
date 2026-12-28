import { describe, expect, it } from 'vitest';

import {
  PORTFOLIO_DELETED_LOGIN_KEPT,
  deleteAccountConsequence,
  deletePortfolioConsequence,
} from './account-deletion';

describe('[ACC-020] what the staff delete prompt says is lost', () => {
  it('[ACC-020] tells an owner the workspace goes with them', () => {
    expect(deleteAccountConsequence('owner')).toBe(
      'Your workspace is deleted with you — every contact, property, conversation and deal, permanently. Teammates keep their logins and start again in their own empty workspace.'
    );
  });

  it.each(['admin', 'agent', 'viewer'])(
    '[ACC-020] tells an %s the workspace stays',
    (role) => {
      expect(deleteAccountConsequence(role)).toBe(
        'Your login is deleted permanently. The workspace and its data stay with your organisation.'
      );
    }
  );

  it.each([undefined, null, ''])(
    '[ACC-020] never promises the workspace stays while the role is %s',
    (role) => {
      const text = deleteAccountConsequence(role);
      expect(text).not.toBe(deleteAccountConsequence('agent'));
      expect(text).toContain(
        'If you own your workspace, it is deleted with you'
      );
      expect(text).toContain('If you are a member of someone else’s');
    }
  );
});

describe('[ACC-031] what the Portfolio delete prompt says is lost', () => {
  it('[ACC-031] tells staff that the workspace and its login stay', () => {
    const text = deletePortfolioConsequence(true);
    expect(text).toContain('Your Portfolio account is deleted permanently');
    expect(text).toContain(
      'Your ConvoReal workspace and the login you use for it stay as they are.'
    );
    expect(text).not.toContain('Your login is deleted');
  });

  it('[ACC-031] states both outcomes when no staff profile is loaded', () => {
    expect(deletePortfolioConsequence(false)).toContain(
      'Your login is deleted too, unless you also use it for a ConvoReal workspace.'
    );
  });

  it('[ACC-031] says afterwards that the login is active and where to delete it', () => {
    expect(PORTFOLIO_DELETED_LOGIN_KEPT.message).toContain(
      'Your login is still active'
    );
    expect(PORTFOLIO_DELETED_LOGIN_KEPT.message).toContain(
      'open More and choose Delete my account'
    );
  });
});
