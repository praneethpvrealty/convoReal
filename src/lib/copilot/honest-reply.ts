const CLAIMS_DONE =
  /\bI(?:'ve|\u2019ve| have)?\s+(?:(?:just|already|now|successfully)\s+)*(?:shared|sent|forwarded|messaged|emailed|scheduled|booked|created|added|updated|changed|deleted|removed|marked|assigned|cancell?ed)\b/i;

export const NOTHING_DONE_REPLY =
  'I have not sent, shared or changed anything. Tell me exactly what you want done, with the listing or contact name, and I will open the right screen for you to confirm it.';

export function claimsCompletedAction(reply: string): boolean {
  return CLAIMS_DONE.test(reply);
}
