import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  deleteAccountConsequence,
  PORTFOLIO_DELETE_CONSEQUENCE,
  PORTFOLIO_DELETED_STILL_SIGNED_IN,
  staysSignedInAfterPortfolioDelete,
} from './account-deletion-text';

describe('[ACC-020] what the staff delete prompt says is lost', () => {
  it('[ACC-020] tells an owner the workspace goes with them', () => {
    expect(deleteAccountConsequence('owner')).toContain(
      'Your workspace is deleted with you: the records of every contact, property, conversation and deal. Teammates keep their logins and start again in their own empty workspace.'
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

  it.each(['owner', undefined])(
    '[BIL-011] tells the payment record and the administrator log apart when the role is %s',
    (role) => {
      const text = deleteAccountConsequence(role);
      expect(text).toContain(
        'If the workspace paid ConvoReal, a record of each payment and refund. It has no names or contact details, but it can be matched to other records'
      );
      expect(text).toContain(
        'An entry in ConvoReal’s administrator log that you deleted the workspace, with its name, your user ID and the number of members, and any earlier entries. That log is separate from the payment records.'
      );
      expect(text).not.toMatch(/seven|eight|year/);
    }
  );

  it.each(['owner', undefined])(
    '[ACC-042] says which files stay, and that invitations do, when the role is %s',
    (role) => {
      const text = deleteAccountConsequence(role);
      expect(text).toContain(
        'Listing photos and videos another workspace still shows, and files an automated flow still uses. Other uploaded files are deleted soon afterwards.'
      );
      expect(text).toContain(
        'Beta invitations, which can include the invited person’s name, phone number and email.'
      );
      expect(text).not.toContain('permanently. Teammates');
    }
  );

  it.each(['owner', undefined])(
    '[ACC-042] says to save records first when the role is %s',
    (role) => {
      expect(deleteAccountConsequence(role)).toContain(
        'save your own copy of any invoices, client payments and other records you must keep. They cannot be restored.'
      );
    }
  );

  it('[ACC-042] leaves the list out for a member, whose workspace stays', () => {
    expect(deleteAccountConsequence('agent')).not.toContain('Some things stay');
  });

  it('[ACC-042] never claims in the last prompt that all data is deleted', () => {
    const row = readFileSync(
      new URL(
        '../../../mobile/components/delete-account-row.tsx',
        import.meta.url
      ),
      'utf8'
    );
    expect(row).toContain("'There is no way to restore what is deleted.'");
    expect(row).not.toContain('Your account and its data are deleted');
  });
});

describe('[ACC-031] what each delete prompt says about the other side', () => {
  it.each(['owner', 'admin', 'agent', 'viewer', undefined])(
    '[ACC-031] tells staff (%s) that a Portfolio goes with the login',
    (role) => {
      expect(deleteAccountConsequence(role)).toContain(
        'If you also use Portfolio with this login, that is deleted too.'
      );
      expect(
        deleteAccountConsequence(role).split('Some things stay')[0]
      ).toContain('Portfolio');
    }
  );

  it('[ACC-031] tells an owner when their login stays', () => {
    expect(PORTFOLIO_DELETE_CONSEQUENCE).toContain(
      'Your login is deleted with it, unless you also use it for a ConvoReal workspace or as a buyer'
    );
  });
});

describe('[ACC-031] who stays signed in after deleting a Portfolio', () => {
  it('[ACC-031] keeps a workspace member or owner whose login was kept', () => {
    expect(staysSignedInAfterPortfolioDelete(false, true)).toBe(true);
  });

  it.each([
    ['the login was kept only for the buyer portal', false, false],
    ['the login was deleted', true, true],
    ['the login was deleted and there is no workspace', true, false],
    ['the server did not say', undefined, true],
  ])('[ACC-031] signs out when %s', (_why, loginDeleted, hasProfile) => {
    expect(staysSignedInAfterPortfolioDelete(loginDeleted, hasProfile)).toBe(
      false
    );
  });

  it('[ACC-031] says why they are still signed in and how to delete the login', () => {
    expect(PORTFOLIO_DELETED_STILL_SIGNED_IN.message).toContain(
      'You are still signed in, because you use the same login for your ConvoReal workspace.'
    );
    expect(PORTFOLIO_DELETED_STILL_SIGNED_IN.message).toContain(
      'open More and choose Delete my account'
    );
  });
});
