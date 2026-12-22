export const EMBEDDED_SIGNUP_SDK_VERSION = 'v27.0';

export type EmbeddedSignupEvent =
  | {
      kind: 'finished';
      phoneNumberId: string;
      wabaId: string;
      businessId: string | null;
      additionalWabaIds: string[];
    }
  | { kind: 'unsupported'; event: string }
  | { kind: 'cancelled'; step: string | null }
  | {
      kind: 'error';
      message: string;
      code: number | null;
      sessionId: string | null;
    };

const GRAPH_ID = /^\d+$/;

function graphId(value: unknown): string | null {
  return typeof value === 'string' && GRAPH_ID.test(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function isFacebookOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    (url.hostname === 'facebook.com' || url.hostname.endsWith('.facebook.com'))
  );
}

export function parseEmbeddedSignupMessage(
  origin: string,
  raw: unknown
): EmbeddedSignupEvent | null {
  if (!isFacebookOrigin(origin)) return null;

  let message: unknown = raw;
  if (typeof raw === 'string') {
    try {
      message = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!message || typeof message !== 'object') return null;

  const { type, event, data } = message as Record<string, unknown>;
  if (type !== 'WA_EMBEDDED_SIGNUP' || typeof event !== 'string') return null;
  const payload =
    data && typeof data === 'object' ? (data as Record<string, unknown>) : {};

  if (event === 'CANCEL') {
    return { kind: 'cancelled', step: text(payload.current_step) };
  }

  if (event === 'ERROR') {
    return {
      kind: 'error',
      message: text(payload.error_message) ?? 'Meta reported an error.',
      code: typeof payload.error_code === 'number' ? payload.error_code : null,
      sessionId: text(payload.session_id),
    };
  }

  if (event !== 'FINISH') return { kind: 'unsupported', event };

  const phoneNumberId = graphId(payload.phone_number_id);
  const wabaId = graphId(payload.waba_id);
  if (!phoneNumberId || !wabaId) {
    return {
      kind: 'error',
      message: 'Meta finished the sign-up without returning a phone number.',
      code: null,
      sessionId: null,
    };
  }

  const wabaIds = Array.isArray(payload.waba_ids) ? payload.waba_ids : [];
  return {
    kind: 'finished',
    phoneNumberId,
    wabaId,
    businessId: graphId(payload.business_id),
    additionalWabaIds: wabaIds
      .map(graphId)
      .filter((id): id is string => id !== null && id !== wabaId),
  };
}

export function embeddedSignupLoginOptions(configId: string) {
  return {
    config_id: configId,
    response_type: 'code',
    override_default_response_type: true,
    extras: { setup: {}, featureType: '', sessionInfoVersion: '3' },
  };
}
