export type ShareLogChannel = 'whatsapp' | 'email';

export interface ShareLogRecipient {
  contact_id: string;
  classification?: string | null;
}

export interface ShareLogPayload {
  property_id: string;
  recipients: ShareLogRecipient[];
  channel?: ShareLogChannel;
  journey_visible?: boolean;
}

export interface ShareLogResponse {
  data?: { recorded?: number; failed?: string[] };
}

export interface ShareLogOutcome {
  recorded: number;
  complete: boolean;
  error: string | null;
}

export const SHARE_LOG_ATTEMPTS = 3;

export const SHARE_UNRECORDED_NOTICE =
  'Shared, but it could not be recorded against the listing. It will not show as already shared.';

function isRefusal(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return (
    typeof status === 'number' &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  );
}

export const PERSONAL_SHARE_SENT = 'Sent';
export const PERSONAL_SHARE_NOT_SENT = 'I did not send it';
export const PERSONAL_SHARE_HINT =
  'Opening the chat records nothing. The share is recorded when you press Sent.';
export const PERSONAL_CHAT_REFUSED =
  'The WhatsApp chat was not opened. Please try again.';
export const PERSONAL_CHAT_WARNING_TITLE = 'Message them yourself?';
export const PERSONAL_CHAT_OPEN_ANYWAY = 'Open WhatsApp';
export const PERSONAL_CHAT_BLOCKED =
  'The WhatsApp chat could not be opened, so nothing was recorded. Please try again.';

export function personalShareQuestion(name: string): string {
  return `Did you send it to ${name}?`;
}

export interface PersonalChatCheck {
  refusal: string | null;
  warning: string | null;
}

export interface PersonalChatResponse {
  data?: { warning?: unknown };
}

export function personalChatAllowed(
  body: PersonalChatResponse | null | undefined
): PersonalChatCheck {
  const warning = body?.data?.warning;
  return {
    refusal: null,
    warning: typeof warning === 'string' && warning ? warning : null,
  };
}

/**
 * GET /api/contacts/[id]/personal-chat did not answer. Only a definite no
 * keeps the chat shut: a check that failed must not stop the member.
 */
export function personalChatFailed(
  status: number | undefined,
  message: unknown
): PersonalChatCheck {
  if (!isRefusal({ status })) return { refusal: null, warning: null };
  return {
    refusal:
      typeof message === 'string' && message ? message : PERSONAL_CHAT_REFUSED,
    warning: null,
  };
}

export async function postShareLog(
  post: (body: string) => Promise<ShareLogResponse | null | undefined>,
  payload: ShareLogPayload
): Promise<ShareLogOutcome> {
  const seen = new Set<string>();
  const recipients = payload.recipients.filter((r) => {
    if (!r.contact_id || seen.has(r.contact_id)) return false;
    seen.add(r.contact_id);
    return true;
  });
  if (recipients.length === 0) {
    return { recorded: 0, complete: true, error: null };
  }

  let pending = recipients;
  let recorded = 0;
  let error: string | null = null;
  for (let attempt = 0; attempt < SHARE_LOG_ATTEMPTS; attempt++) {
    let res: ShareLogResponse | null | undefined;
    try {
      res = await post(JSON.stringify({ ...payload, recipients: pending }));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      if (isRefusal(err)) break;
      continue;
    }
    error = null;
    const count = Number(res?.data?.recorded);
    recorded += Number.isFinite(count) ? count : 0;
    const failed = new Set(
      Array.isArray(res?.data?.failed) ? res.data.failed : []
    );
    pending = pending.filter((r) => failed.has(r.contact_id));
    if (pending.length === 0) break;
  }

  const missing = recipients.length - recorded;
  if (missing <= 0) return { recorded, complete: true, error: null };
  return {
    recorded,
    complete: false,
    error:
      error ??
      `${missing} of ${recipients.length} share${recipients.length === 1 ? '' : 's'} could not be recorded`,
  };
}
