const KEPT_AFTER_DELETION = `Some things stay after a workspace is deleted:
• Most uploaded files, such as listing photos, videos, documents and call recordings. Some can still be opened by anyone with the link.
• Beta invitations, which can include the invited person’s name, phone number and email.
• If the workspace paid ConvoReal, a record of each payment. It has no names or contact details, but it can be matched to other records, such as the payment provider’s.
• Any earlier entry in ConvoReal’s administrator log, with the workspace name. That log is separate from the payment records, and deleting here adds nothing to it.

The privacy policy explains each of these.`;

const OWNER_CONSEQUENCE = `Your workspace is deleted with you: the records of every contact, property, conversation and deal. Teammates keep their logins and start again in their own empty workspace.

${KEPT_AFTER_DELETION}`;

const MEMBER_CONSEQUENCE =
  'Your login is deleted permanently. The workspace and its data stay with your organisation.';

const UNKNOWN_ROLE_CONSEQUENCE = `Your login is deleted permanently. If you own your workspace, it is deleted with you: the records of every contact, property, conversation and deal. Teammates start again in their own empty workspace. If you are a member of someone else’s, it stays with your organisation.

${KEPT_AFTER_DELETION}`;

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
