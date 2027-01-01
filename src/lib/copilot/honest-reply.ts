const CLAIMED_VERBS = [
  'shared',
  'sent',
  'forwarded',
  'messaged',
  'emailed',
  'scheduled',
  'booked',
  'created',
  'added',
  'updated',
  'changed',
  'deleted',
  'removed',
  'marked',
  'assigned',
  'cancell?ed',
  'noted',
  'saved',
  'recorded',
  'logged',
  'stored',
  'registered',
  'captured',
  'entered',
  'remembered',
  'selected',
  'chosen?',
  'picked',
  'applied',
  'tagged',
  'set(?!\\s+out\\b)',
].join('|');

const CLAIMS_DONE = new RegExp(
  `\\bI(?:'ve|\u2019ve| have)?\\s+(?:(?:just|already|now|also|successfully)\\s+)*(?:${CLAIMED_VERBS})\\b(?!\\s+nothing\\b)`,
  'i'
);

export const NOTHING_DONE_REPLY =
  'I have not sent, shared, saved or changed anything. Tell me exactly what you want done, with the listing or contact name, and I will open the right screen for you to confirm it.';

export function claimsCompletedAction(reply: string): boolean {
  return CLAIMS_DONE.test(reply);
}
