const KEPT_RECORDS_NOTICE =
  'workspace paid ConvoReal, a record of each payment is kept. It has no names or contact details, but it can still be matched to other records, such as the payment provider’s. ConvoReal’s administrator log is separate: deleting here adds nothing to it, but any earlier entry stays, with the workspace name. The privacy policy explains both.';

const OWNER_CONSEQUENCE = `Your workspace is deleted with you — every contact, property, conversation and deal, permanently. Teammates keep their logins and start again in their own empty workspace. If the ${KEPT_RECORDS_NOTICE}`;

const MEMBER_CONSEQUENCE =
  'Your login is deleted permanently. The workspace and its data stay with your organisation.';

const UNKNOWN_ROLE_CONSEQUENCE = `Your login is deleted permanently. If you own your workspace, it is deleted with you — every contact, property, conversation and deal — and teammates start again in their own empty workspace. If that ${KEPT_RECORDS_NOTICE} If you are a member of someone else’s, it stays with your organisation.`;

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
