import {
  PERSONAL_CHAT_BLOCKED,
  personalChatRefusal,
} from '@shared/lib/inventory/share-log-request';

import { apiFetch, ApiError } from '@/lib/api';

/**
 * Opens a contact's chat in the agent's own WhatsApp once the server says
 * WhatsApp is not limiting messages to them. Resolves to why it did not open,
 * or null. Nothing is recorded here: the app cannot see whether the agent
 * pressed send there.
 */
export async function openPersonalChat(
  contactId: string,
  url: string,
  open: (url: string) => Promise<unknown>
): Promise<string | null> {
  try {
    await apiFetch(`/api/contacts/${contactId}/personal-chat`);
  } catch (err) {
    return err instanceof ApiError
      ? personalChatRefusal(err.status, err.message)
      : personalChatRefusal(undefined, null);
  }
  try {
    await open(url);
    return null;
  } catch {
    return PERSONAL_CHAT_BLOCKED;
  }
}
