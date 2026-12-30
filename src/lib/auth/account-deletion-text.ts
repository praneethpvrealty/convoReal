const KEPT_AFTER_DELETION = `Before you delete a workspace, save your own copy of any invoices, client payments and other records you must keep. They cannot be restored.

Some things stay after a workspace is deleted:
• Listing photos and videos another workspace still shows, and files an automated flow still uses. Other uploaded files are deleted soon afterwards.
• Beta invitations, which can include the invited person’s name, phone number and email.
• If the workspace paid ConvoReal, a record of each payment and refund. It has no names or contact details, but it can be matched to other records, such as the payment provider’s.
• An entry in ConvoReal’s administrator log that you deleted the workspace, with its name, your user ID and the number of members, and any earlier entries. That log is separate from the payment records.

The privacy policy explains each of these.`;

const OWNER_CONSEQUENCE = `Your workspace is deleted with you: the records of every contact, property, conversation and deal. Teammates keep their logins and start again in their own empty workspace.`;

const MEMBER_CONSEQUENCE =
  'Your login is deleted permanently. The workspace and its data stay with your organisation.';

const UNKNOWN_ROLE_CONSEQUENCE = `Your login is deleted permanently. If you own your workspace, it is deleted with you: the records of every contact, property, conversation and deal. Teammates start again in their own empty workspace. If you are a member of someone else’s, it stays with your organisation.`;

const PORTFOLIO_GOES_TOO =
  'If you also use Portfolio with this login, that is deleted too.';

/** What the Portfolio delete prompt says an owner loses. The server keeps
 *  a login that is also used for a workspace or for the buyer portal. */
export const PORTFOLIO_DELETE_CONSEQUENCE =
  'Your Portfolio is deleted permanently and unlinked from every agency you are connected to. You stop receiving WhatsApp updates about your properties. Your login is deleted with it, unless you also use it for a ConvoReal workspace or as a buyer: then your login and the rest of what it opens stay.';

/**
 * Whether the mobile app stays signed in after a Portfolio delete. The server
 * can also keep a login that is only a buyer's, and the app has no buyer side
 * to show them, so it takes a workspace profile as well. The website always
 * signs out: opening the portal again with a live session would create it
 * again (ACC-043).
 */
export function staysSignedInAfterPortfolioDelete(
  loginDeleted: boolean | undefined,
  hasWorkspaceProfile: boolean
): boolean {
  return loginDeleted === false && hasWorkspaceProfile;
}

export const PORTFOLIO_DELETED_STILL_SIGNED_IN = {
  title: 'Portfolio deleted',
  message:
    'You are still signed in, because you use the same login for your ConvoReal workspace. To delete that login too, open More and choose Delete my account.',
};

/**
 * What the staff delete prompt says this user loses. The server decides
 * from its own read of the role, so a profile that has not loaded must not
 * be described as a member's: an owner would be told their data stays.
 * Whether the login also has a Portfolio is not known here either, so every
 * prompt says what happens to one. The website and the mobile app both use it.
 */
export function deleteAccountConsequence(
  accountRole: string | null | undefined
): string {
  const lost = !accountRole
    ? UNKNOWN_ROLE_CONSEQUENCE
    : accountRole === 'owner'
      ? OWNER_CONSEQUENCE
      : MEMBER_CONSEQUENCE;
  const kept = lost === MEMBER_CONSEQUENCE ? '' : `\n\n${KEPT_AFTER_DELETION}`;
  return `${lost} ${PORTFOLIO_GOES_TOO}${kept}`;
}
