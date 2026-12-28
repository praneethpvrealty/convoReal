const OWNER_CONSEQUENCE =
  'Your workspace is deleted with you — every contact, property, conversation and deal, permanently. Teammates keep their logins and start again in their own empty workspace.';

const MEMBER_CONSEQUENCE =
  'Your login is deleted permanently. The workspace and its data stay with your organisation.';

const UNKNOWN_ROLE_CONSEQUENCE =
  'Your login is deleted permanently. If you own your workspace, it is deleted with you — every contact, property, conversation and deal — and teammates start again in their own empty workspace. If you are a member of someone else’s, it stays with your organisation.';

/**
 * What the staff delete prompt says this user loses. The server decides
 * from its own read of the role, so a profile that has not loaded must not
 * be described as a member's: an owner would be told their data stays.
 */
export function deleteAccountConsequence(
  accountRole: string | null | undefined
): string {
  if (!accountRole) return UNKNOWN_ROLE_CONSEQUENCE;
  return accountRole === 'owner' ? OWNER_CONSEQUENCE : MEMBER_CONSEQUENCE;
}

const PORTFOLIO_CONSEQUENCE =
  'Your Portfolio account is deleted permanently and unlinked from every agency you are connected to. You stop receiving WhatsApp updates about your properties.';

/**
 * The Portfolio delete prompt. A missing profile is either an owner who
 * is not staff or one whose profile has not loaded, so that wording is
 * true of both.
 */
export function deletePortfolioConsequence(hasStaffProfile: boolean): string {
  return hasStaffProfile
    ? `${PORTFOLIO_CONSEQUENCE} Your ConvoReal workspace and the login you use for it stay as they are.`
    : `${PORTFOLIO_CONSEQUENCE} Your login is deleted too, unless you also use it for a ConvoReal workspace.`;
}

export const PORTFOLIO_DELETED_LOGIN_KEPT = {
  title: 'Portfolio account deleted',
  message:
    'Your login is still active because you also use it for your ConvoReal workspace. To delete it as well, open More and choose Delete my account.',
};
