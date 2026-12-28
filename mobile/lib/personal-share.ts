import {
  PERSONAL_CHAT_BLOCKED,
  personalChatAllowed,
  personalChatFailed,
  type PersonalChatCheck,
  type PersonalChatResponse,
} from '@shared/lib/inventory/share-log-request';

import { apiFetch, ApiError } from '@/lib/api';

async function checkPersonalChat(
  contactId: string
): Promise<PersonalChatCheck> {
  try {
    return personalChatAllowed(
      await apiFetch<PersonalChatResponse>(
        `/api/contacts/${contactId}/personal-chat`
      )
    );
  } catch (err) {
    return err instanceof ApiError
      ? personalChatFailed(err.status, err.message)
      : personalChatFailed(undefined, null);
  }
}

/**
 * Opens a contact's chat in the agent's own WhatsApp. While WhatsApp is
 * limiting marketing messages to them it resolves to a warning instead, and
 * opens once called again with `confirmed`. A refusal says why it did not
 * open; neither means it did. Nothing is recorded here: the app cannot see
 * whether the agent pressed send there.
 */
export async function openPersonalChat(
  contactId: string,
  url: string,
  open: (url: string) => Promise<unknown>,
  confirmed = false
): Promise<PersonalChatCheck> {
  if (!confirmed) {
    const check = await checkPersonalChat(contactId);
    if (check.refusal || check.warning) return check;
  }
  try {
    await open(url);
    return { refusal: null, warning: null };
  } catch {
    return { refusal: PERSONAL_CHAT_BLOCKED, warning: null };
  }
}
