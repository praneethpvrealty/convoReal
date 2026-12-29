export const BLOCK_CONTACT_LABEL = 'Block this person';

export const BLOCK_CONTACT_HINT =
  'Their WhatsApp messages no longer reach ConvoReal and are not saved, and enquiries from their number are refused. Nothing is sent to them either. They can still message or call the number itself.';

export const BLOCK_CONTACT_CONFIRM =
  'Messages they send while blocked cannot be recovered later.';

export const UNBLOCK_CONTACT_DONE =
  'Unblocked. Do not contact stays on until you turn it off.';

export function blockContactNote(blocked: boolean): string {
  return blocked
    ? 'Blocked — incoming messages are dropped and Do not contact is on.'
    : 'Unblocked — incoming messages arrive again. Do not contact is unchanged.';
}
