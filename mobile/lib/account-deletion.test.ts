import { describe, expect, it } from 'vitest';

import { deleteAccountConsequence } from './account-deletion';

describe('[ACC-020] what the staff delete prompt says is lost', () => {
  it('[ACC-020] tells an owner the workspace goes with them', () => {
    expect(deleteAccountConsequence('owner')).toBe(
      'Your workspace is deleted with you — every contact, property, conversation and deal, permanently. Teammates keep their logins and start again in their own empty workspace. If the workspace paid ConvoReal, a record of each payment is kept. It has no names or contact details, but it can still be matched to other records, such as the payment provider’s. ConvoReal’s administrator log is separate: deleting here adds nothing to it, but any earlier entry stays, with the workspace name. The privacy policy explains both.'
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

  it.each(['owner', undefined])(
    '[BIL-005] tells the payment record and the administrator log apart when the role is %s',
    (role) => {
      const text = deleteAccountConsequence(role);
      expect(text).toContain(
        'workspace paid ConvoReal, a record of each payment is kept. It has no names or contact details, but it can still be matched to other records'
      );
      expect(text).toContain(
        'administrator log is separate: deleting here adds nothing to it, but any earlier entry stays, with the workspace name.'
      );
    }
  );

  it('[BIL-005] leaves it out for a member, whose workspace stays', () => {
    expect(deleteAccountConsequence('agent')).not.toMatch(
      /payment|administrator log/
    );
  });
});
