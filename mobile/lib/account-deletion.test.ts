import { describe, expect, it } from 'vitest';

import {
  deleteAccountConsequence,
  PORTFOLIO_DELETE_CONSEQUENCE,
} from './account-deletion';

describe('[ACC-020] what the staff delete prompt says is lost', () => {
  it('[ACC-020] tells an owner the workspace goes with them', () => {
    expect(deleteAccountConsequence('owner')).toContain(
      'Your workspace is deleted with you — every contact, property, conversation and deal, permanently. Teammates keep their logins and start again in their own empty workspace.'
    );
  });

  it.each(['admin', 'agent', 'viewer'])(
    '[ACC-020] tells an %s the workspace stays',
    (role) => {
      expect(deleteAccountConsequence(role)).toContain(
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

describe('[ACC-031] what each delete prompt says about the other side', () => {
  it.each(['owner', 'admin', 'agent', 'viewer', undefined])(
    '[ACC-031] tells staff (%s) that a Portfolio goes with the login',
    (role) => {
      expect(deleteAccountConsequence(role)).toContain(
        'If you also use Portfolio with this login, that is deleted too.'
      );
    }
  );

  it('[ACC-031] tells an owner when their login stays', () => {
    expect(PORTFOLIO_DELETE_CONSEQUENCE).toContain(
      'Your login is deleted with it, unless you also use it for a ConvoReal workspace or as a buyer'
    );
  });
});
