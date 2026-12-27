import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { deleteAccountConsequence } from './account-deletion';

describe('[ACC-020] what the staff delete prompt says is lost', () => {
  it('[ACC-020] tells an owner the workspace goes with them', () => {
    expect(deleteAccountConsequence('owner')).toContain(
      'Your workspace is deleted with you: the records of every contact, property, conversation and deal. Teammates keep their logins and start again in their own empty workspace.'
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
        'If the workspace paid ConvoReal, a record of each payment. It has no names or contact details, but it can be matched to other records'
      );
      expect(text).toContain(
        'That log is separate from the payment records, and deleting here adds nothing to it.'
      );
      expect(text).not.toMatch(/eight|year/);
    }
  );

  it.each(['owner', undefined])(
    '[ACC-022] says files and invitations stay when the role is %s',
    (role) => {
      const text = deleteAccountConsequence(role);
      expect(text).toContain('Most uploaded files');
      expect(text).toContain('can still be opened by anyone with the link');
      expect(text).toContain(
        'Beta invitations, which can include the invited person’s name, phone number and email.'
      );
      expect(text).not.toContain('permanently. Teammates');
    }
  );

  it('[ACC-022] leaves the list out for a member, whose workspace stays', () => {
    expect(deleteAccountConsequence('agent')).not.toContain('Some things stay');
  });

  it('[ACC-022] never claims in the last prompt that all data is deleted', () => {
    const row = readFileSync(
      new URL('../components/delete-account-row.tsx', import.meta.url),
      'utf8'
    );
    expect(row).toContain("'There is no way to restore what is deleted.'");
    expect(row).not.toContain('Your account and its data are deleted');
  });
});
