import type { JourneyEnquiryEntry } from '@shared/lib/journey/enquiries';

import {
  attachmentRejection,
  attachmentUploadTimeoutMs,
  storageErrorMessage,
} from './attachments';
import { signOut } from './auth-store';
import { isSessionEnded } from './ended-session';
import { ENV } from './env';
import { isDefinitiveAuthFailure } from './session-expiry';
import { trackedFetch } from './tracked-fetch';
import { supabase } from './supabase';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Seconds the server asked us to wait, from a 429's Retry-After.
     *  A refusal that names its own reset is a wait, not a failure. */
    readonly retryAfterSeconds?: number,
    /** The route's own `code`, when a refusal is one the caller can
     *  answer (a 409 BROKERAGE_REQUIRED asks for a figure, not a retry). */
    readonly code?: string,
    readonly data?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** A refusal the server will lift on its own once the window resets. */
export function isRateLimited(err: unknown): boolean {
  return err instanceof ApiError && err.status === 429;
}

/** A request that never came back within REQUEST_TIMEOUT_MS. */
export const API_TIMEOUT_STATUS = 408;
/** A request the caller abandoned (e.g. Cancel on a bulk import). */
export const API_CANCELLED_STATUS = 499;

export function isTimeout(err: unknown): boolean {
  return err instanceof ApiError && err.status === API_TIMEOUT_STATUS;
}

export function isCancelled(err: unknown): boolean {
  return err instanceof ApiError && err.status === API_CANCELLED_STATUS;
}

/**
 * How long one call may stall before it is abandoned. React Native's
 * fetch has no default timeout: a connection that is accepted and never
 * answered leaves the promise pending forever — no rejection, so no
 * caller can react. That is how a single contact import left the sheet's
 * spinner running with nothing written server-side.
 */
const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Uploads get their own budget. A 16 MB video — WhatsApp's ceiling —
 * takes well over 20 seconds on Indian mobile data, so the ordinary
 * timeout would abort a transfer that was progressing fine and leave
 * the agent re-picking the same file.
 */
const UPLOAD_TIMEOUT_MS = 180_000;

const NO_RESPONSE =
  'The server did not respond — check your connection and try again.';

function isReadOnly(method: string | undefined): boolean {
  return ['GET', 'HEAD'].includes((method ?? 'GET').toUpperCase());
}

const requestOf = new WeakMap<Response, AbortController>();

/**
 * Read a reply's body within the same limit as the request. fetch settles
 * once the headers arrive, so a connection that dies after them leaves the
 * read pending forever. When the server may already have changed something,
 * the message asks for a check rather than a retry.
 */
async function readJson(
  res: Response,
  mayHaveSaved: boolean,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new ApiError(
          API_TIMEOUT_STATUS,
          mayHaveSaved
            ? 'The connection dropped before the reply finished — check whether it went through before trying again.'
            : NO_RESPONSE
        )
      );
      requestOf.get(res)?.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([res.json(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  callerSignal?: AbortSignal | null,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  // A caller that gave up between calls (Cancel during a bulk import)
  // hands over a signal that has already fired, so its 'abort' event
  // will never arrive — check the flag as well as subscribing.
  if (callerSignal?.aborted) controller.abort();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  callerSignal?.addEventListener?.('abort', abortFromCaller);

  try {
    const res = await trackedFetch(url, { ...init, signal: controller.signal });
    requestOf.set(res, controller);
    return res;
  } catch (err) {
    if (callerSignal?.aborted) {
      throw new ApiError(API_CANCELLED_STATUS, 'Cancelled');
    }
    if (controller.signal.aborted) {
      throw new ApiError(API_TIMEOUT_STATUS, NO_RESPONSE);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener?.('abort', abortFromCaller);
  }
}

/**
 * Call a Next.js API route with the current Supabase access token as
 * `Authorization: Bearer` — the transport the web repo's
 * `src/lib/supabase/server.ts` accepts alongside cookies. supabase-js
 * refreshes the session under us; always read it at call time, never
 * cache the token.
 */
/**
 * Canonical API origin. If EXPO_PUBLIC_API_BASE_URL points at a domain
 * that 308-redirects (apex → www), fetch follows the redirect but the
 * spec STRIPS the Authorization header on the cross-origin hop — every
 * authenticated call then lands as anonymous and 401s while direct
 * Supabase reads keep working. The first apiFetch detects the final
 * origin from the response and pins it for all later calls.
 */
let resolvedBase: string | null = null;

export function apiBase(): string {
  return resolvedBase ?? ENV.apiBaseUrl;
}

/**
 * `RequestInit` plus a per-call timeout. A few routes do real work
 * behind the request — a property share hands one message at a time to
 * Meta's Cloud API, which is several seconds per hop — and the default
 * budget abandons them while the server is still sending, so the agent
 * reads "did not respond" for messages that were on their way.
 */
export type ApiRequestInit = RequestInit & {
  timeoutMs?: number;
  /** A POST that changes nothing, so it can be repeated like a GET. */
  readOnly?: boolean;
};

export async function apiFetch<T>(
  path: string,
  init?: ApiRequestInit
): Promise<T> {
  const res = await apiResponse(path, init);
  // 204 No Content (e.g. DELETE /api/properties/[id]) has an empty body —
  // res.json() would throw and turn a successful call into an error dialog.
  if (res.status === 204) return undefined as T;
  const mayHaveSaved = !(init?.readOnly ?? isReadOnly(init?.method));
  return (await readJson(res, mayHaveSaved, init?.timeoutMs)) as T;
}

export async function apiResponse(
  path: string,
  init?: ApiRequestInit
): Promise<Response> {
  const { signal: callerSignal, timeoutMs, readOnly, ...rest } = init ?? {};
  // Replaying a body is only safe when the call has no side effect.
  const isIdempotent = readOnly ?? isReadOnly(rest.method);

  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    throw new ApiError(401, 'Not signed in');
  }

  // A multipart body carries its own content type, including the
  // boundary the runtime generates. Naming it ourselves produces a
  // header with no boundary, and the server parses an empty form.
  const isMultipart =
    typeof FormData !== 'undefined' && rest.body instanceof FormData;

  const doFetch = (base: string, token: string) =>
    fetchWithTimeout(
      `${base}${path}`,
      {
        ...rest,
        headers: {
          ...(isMultipart ? null : { 'Content-Type': 'application/json' }),
          ...rest.headers,
          Authorization: `Bearer ${token}`,
        },
      },
      callerSignal,
      timeoutMs ?? (isMultipart ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
    );

  let res = await doFetch(apiBase(), session.access_token);

  try {
    const finalOrigin = res.url ? new URL(res.url).origin : null;
    if (finalOrigin && finalOrigin !== new URL(apiBase()).origin) {
      // Pin the real origin for every later call either way.
      resolvedBase = finalOrigin;
      // Re-issuing a POST here would send the body twice — the redirected
      // hop may already have reached the server, so a replay can create
      // the record again. Only idempotent calls are repeated; a mutating
      // one that lost its Authorization header on the hop comes back 401
      // and is retried below, which is safe because a 401 means nothing
      // ran.
      if (isIdempotent) res = await doFetch(resolvedBase, session.access_token);
    }
  } catch {
    // res.url unavailable — keep the configured base.
  }

  // GoTrue can revoke an access token (e.g. a sign-out on another
  // surface) while PostgREST still accepts it, so direct table reads
  // keep working but `auth.getUser()` on the API returns 401. A forced
  // refresh mints a valid token — retry once with it.
  let token = session.access_token;
  let refreshDied = false;
  if (res.status === 401 && !isSessionEnded(session)) {
    const { data, error: refreshError } = await supabase.auth.refreshSession();
    if (data.session) {
      token = data.session.access_token;
      res = await doFetch(apiBase(), token);
    } else {
      refreshDied = isDefinitiveAuthFailure(refreshError);
    }
  }

  // Deterministic redirect fallback: some RN fetch stacks don't expose
  // the final URL, so the origin detection above can miss the apex →
  // www 308 (which strips Authorization). If we're still 401 on an
  // apex base, try the www variant directly and pin it when it works.
  if (res.status === 401 && !resolvedBase) {
    const u = new URL(ENV.apiBaseUrl);
    if (!u.hostname.startsWith('www.')) {
      u.hostname = `www.${u.hostname}`;
      const wwwRes = await doFetch(u.origin, token);
      if (wwwRes.status !== 401) {
        resolvedBase = u.origin;
        res = wwwRes;
      }
    }
  }

  // Still 401 and the refresh token is dead: the stored session was
  // revoked (a sign-out on another surface — e.g. Den ↔ staff
  // switching). Reads keep working until the cached token expires,
  // which hides the breakage — recover by forcing a clean sign-in.
  if (res.status === 401 && refreshDied) {
    await signOut('expired');
    throw new ApiError(401, 'Session expired — please sign in again.');
  }

  if (!res.ok) {
    const body = (await readJson(res, false, timeoutMs).catch((err) => {
      if (isTimeout(err)) throw err;
      return null;
    })) as {
      error?: string;
      code?: string;
      data?: unknown;
      retry_after_seconds?: number;
    } | null;
    const retryAfter =
      Number(res.headers?.get?.('Retry-After')) || body?.retry_after_seconds;
    throw new ApiError(
      res.status,
      body?.error ?? `Request failed (${res.status})`,
      Number.isFinite(retryAfter) && retryAfter
        ? Number(retryAfter)
        : undefined,
      typeof body?.code === 'string' ? body.code : undefined,
      body?.data
    );
  }
  return res;
}

/** Bearer headers for non-JSON requests (e.g. <Image> media fetches). */
export async function authHeaders(): Promise<Record<string, string>> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session ? { Authorization: `Bearer ${session.access_token}` } : {};
}

/**
 * Permanently delete the caller's login. An owner also takes the
 * workspace and all of its data; teammates are moved to their own
 * fresh workspaces first. A Portfolio on the same login goes with it.
 * Irreversible — always confirm before calling.
 */
export function deleteAccount() {
  return apiFetch<{ ok: boolean; workspaceDeleted: boolean }>(
    '/api/account/delete',
    {
      method: 'DELETE',
      body: JSON.stringify({ confirm: 'DELETE' }),
    }
  );
}

/** Register this device's Expo push token so the backend can push to it. */
export function registerDevice(token: string, platform: string) {
  return apiFetch<{ data?: { ok: boolean }; error?: string }>(
    '/api/notifications/register-device',
    {
      method: 'POST',
      body: JSON.stringify({ token, platform }),
    }
  );
}

// ------------------------------------------------------------------
// Typed wrappers for the routes the app uses today
// ------------------------------------------------------------------

// ------------------------------------------------------------------
// Google Maps proxies — the key stays on the server; mobile calls the
// same /api/maps/* routes the web autocompletes use. A 501 means no
// GOOGLE_MAPS_API_KEY is configured; callers degrade gracefully.
// ------------------------------------------------------------------

/** UUIDv4 from the getRandomValues polyfill — Places session token. */
export function sessionToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface PlaceSuggestion {
  place_id: string;
  main_text: string;
  secondary_text: string;
}

export function placesAutocomplete(input: string, session: string) {
  return apiFetch<{ suggestions: PlaceSuggestion[] }>(
    `/api/maps/autocomplete?input=${encodeURIComponent(input)}&session=${session}`
  );
}

export function placeDetails(placeId: string, session: string) {
  return apiFetch<{
    place: {
      place_id: string;
      name: string;
      formatted_address: string;
      latitude: number;
      longitude: number;
      sublocality?: string | null;
      city?: string | null;
    };
  }>(
    `/api/maps/place-details?place_id=${encodeURIComponent(placeId)}&session=${session}`
  );
}

/**
 * AI draft replies for a conversation — POST /api/whatsapp/suggest-replies.
 * Returns 2-3 short reply options built from the recent messages; the
 * agent taps one to insert it into the composer. Empty array when the
 * server has no Gemini key or there's nothing to reply to.
 */
export function suggestReplies(conversationId: string) {
  return apiFetch<{ suggestions: string[] }>('/api/whatsapp/suggest-replies', {
    method: 'POST',
    body: JSON.stringify({ conversation_id: conversationId }),
  });
}

/** Contract of POST /api/whatsapp/send (src/app/api/whatsapp/send/route.ts).
 *  `replyToMessageId` quotes an earlier message in the same thread — the
 *  server resolves it to Meta's wamid so WhatsApp renders the quote. */
export function sendTextMessage(
  conversationId: string,
  text: string,
  replyToMessageId?: string,
  pausesBot = false
) {
  return apiFetch<{ message?: unknown; error?: string }>('/api/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify({
      conversation_id: conversationId,
      message_type: 'text',
      content_text: text,
      ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {}),
      ...(pausesBot ? { pauses_bot: true } : {}),
    }),
  });
}

/** Persist a personal WhatsApp hand-off to a journey item for timeline traceability. */
export function logPersonalWhatsAppJourneySend(args: {
  itemId: string;
  message: string;
  source: 'web' | 'mobile';
}) {
  return apiFetch<{
    ok: boolean;
    duplicate: boolean;
    eventId: string | null;
  }>('/api/journey/events', {
    method: 'POST',
    body: JSON.stringify({
      item_id: args.itemId,
      message: args.message,
      source: args.source,
    }),
  });
}

/** Remove journey branches and the deals opened from them; the app
 *  never deletes journey_items itself. */
export function removeJourneyItems(
  input:
    { itemIds: string[] } | { mode: 'buyer' | 'property'; subjectId: string }
) {
  return apiFetch<{
    data: {
      items: number;
      deals: number;
      failed_deals?: string[];
      failed_message?: string;
    };
  }>('/api/journey/remove', {
    method: 'POST',
    body: JSON.stringify(
      'itemIds' in input
        ? { item_ids: input.itemIds }
        : { mode: input.mode, subject_id: input.subjectId }
    ),
  });
}

export function addJourneyItem(body: {
  contactId: string;
  propertyId: string;
}) {
  return apiFetch<{
    data: {
      item_id: string;
      outcome: 'added' | 'shown' | 'already_on_journey';
    };
  }>('/api/journey/items', {
    method: 'POST',
    body: JSON.stringify({
      contact_id: body.contactId,
      property_id: body.propertyId,
    }),
  });
}

export function setJourneyBranchStatus(body: {
  itemId: string;
  action: 'drop' | 'reactivate';
  reason?: string;
}) {
  return apiFetch<{ data: { item_id: string } }>('/api/journey/status', {
    method: 'POST',
    body: JSON.stringify({
      item_id: body.itemId,
      action: body.action,
      reason: body.reason,
    }),
  });
}

export function updateJourneyOverview(body: Record<string, unknown>) {
  return apiFetch<{ ok: boolean }>('/api/journey/overview', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function loadJourneyCompartments(mode: 'buyer' | 'property') {
  return apiFetch<{
    data: { scope: 'team' | 'agent'; focus: string[] };
  }>(`/api/journey/compartments?mode=${mode}`);
}

export function setJourneyCompartment(body: {
  mode: 'buyer' | 'property';
  subjectId: string;
  compartment: 'focus' | 'passive';
}) {
  return apiFetch<{ data: { compartment: 'focus' | 'passive' } }>(
    '/api/journey/compartments',
    { method: 'POST', body: JSON.stringify(body) }
  );
}

export function loadJourneyEnquiries(
  mode: 'buyer' | 'property',
  subjectId: string
) {
  return apiFetch<{ data: JourneyEnquiryEntry[] }>(
    `/api/journey/enquiries?mode=${mode}&subjectId=${subjectId}`
  );
}

export function loadJourneyOverview(mode: 'buyer' | 'property') {
  return apiFetch<{
    data: {
      subject_id: string;
      lifecycle_status: 'active' | 'completed' | 'paused' | 'not_proceeding';
      closure_reason?: string | null;
      closed_at?: string | null;
      archived_at?: string | null;
      sort_order: number;
    }[];
  }>(`/api/journey/overview?mode=${mode}`);
}

export function addJourneyStageNote(args: { itemId: string; note: string }) {
  return apiFetch<{
    data: {
      id: string;
      item_id: string;
      stage_id: string | null;
      stage_name: string;
      stage_color?: string | null;
      note: string;
      created_by_name?: string | null;
      created_at: string;
    };
  }>('/api/journey/stage-notes', {
    method: 'POST',
    body: JSON.stringify({
      item_id: args.itemId,
      note: args.note,
    }),
  });
}

/**
 * Send into a WhatsApp group — POST /api/whatsapp/groups/{id}/send.
 *
 * A group thread cannot use /api/whatsapp/send: that route resolves the
 * conversation's contact, and a group conversation has none. There is
 * also no 24-hour window to check here, and no template fallback to
 * offer if one were closed.
 */
export function sendGroupMessage(opts: {
  groupId: string;
  text?: string;
  media?: StagedMedia;
  caption?: string;
  replyToMessageId?: string;
}) {
  return apiFetch<{ success: boolean }>(
    `/api/whatsapp/groups/${encodeURIComponent(opts.groupId)}/send`,
    {
      method: 'POST',
      body: JSON.stringify(
        opts.media
          ? {
              message_type: 'media',
              media_url: opts.media.media_url,
              media_kind: opts.media.media_kind,
              media_filename: opts.media.filename,
              ...(opts.caption ? { content_text: opts.caption } : {}),
              ...(opts.replyToMessageId
                ? { reply_to_message_id: opts.replyToMessageId }
                : {}),
            }
          : {
              message_type: 'text',
              content_text: opts.text,
              ...(opts.replyToMessageId
                ? { reply_to_message_id: opts.replyToMessageId }
                : {}),
            }
      ),
    }
  );
}

/**
 * Engine-local message state — PATCH /api/whatsapp/messages/{id}.
 *
 * 'pin'/'unpin' mark a message for the team; 'hide'/'restore' control
 * whether it appears in this account's inbox. None of them touch the
 * contact's copy: WhatsApp offers no way to recall a sent message, and
 * no way to pin one outside a group.
 */
export function setMessageState(
  messageId: string,
  action: 'pin' | 'unpin' | 'hide' | 'restore'
) {
  return apiFetch<{ data: { id: string; action: string } }>(
    `/api/whatsapp/messages/${encodeURIComponent(messageId)}`,
    { method: 'PATCH', body: JSON.stringify({ action }) }
  );
}

export interface StagedMedia {
  media_url: string;
  media_kind: 'image' | 'video' | 'audio' | 'document';
  filename: string | null;
  mime_type: string;
  size: number;
}

/** What /api/whatsapp/media/upload-url hands back. */
interface SignedChatUpload extends StagedMedia {
  /** Absolute Supabase Storage URL; PUT the bytes here. */
  upload_url: string;
}

/**
 * The size of a file the picker handed us, in bytes.
 *
 * Also the readability check: a pick the platform names but will not
 * open — a cloud-only gallery item, a cache entry already swept — fails
 * here rather than as a dropped upload the agent is told to retry.
 */
export async function localFileSize(uri: string): Promise<number> {
  const { File } = await import('expo-file-system');
  const file = new File(uri);
  const size = file.exists ? (file.size ?? 0) : 0;
  if (!size) {
    throw new ApiError(400, 'Could not read that file — pick it again.');
  }
  return size;
}

/**
 * PUT a local file to a signed Supabase Storage URL.
 *
 * expo-file-system streams it off disk natively, so the bytes never
 * cross the JavaScript bridge: a 50 MB deed costs no memory, and there
 * is no multipart body or Blob for React Native's networking layer to
 * rebuild. Those two shapes are what had never once uploaded from this
 * app — a raw PUT with the file as the body is exactly the request the
 * signed URL was verified against.
 *
 * A non-2xx comes back as a value rather than a throw, so storage's own
 * refusal reaches the agent instead of being flattened into "try
 * again" — the shape of error that hid this bug for as long as it did.
 */
export async function putFileToSignedUrl(opts: {
  uri: string;
  uploadUrl: string;
  contentType: string;
  timeoutMs: number;
}): Promise<void> {
  const { File } = await import('expo-file-system');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  let result: { status: number; body: string };
  try {
    result = await new File(opts.uri).upload(opts.uploadUrl, {
      httpMethod: 'PUT',
      mimeType: opts.contentType,
      headers: {
        'content-type': opts.contentType,
        'cache-control': 'max-age=3600',
        'x-upsert': 'false',
      },
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted) {
      throw new ApiError(
        API_TIMEOUT_STATUS,
        'The upload timed out — check your connection and try again.'
      );
    }
    throw new ApiError(0, 'Could not reach storage — try again.');
  } finally {
    clearTimeout(timer);
  }

  if (result.status < 200 || result.status >= 300) {
    throw new ApiError(result.status, storageErrorMessage(result));
  }
}

/**
 * Stage an attachment for sending.
 *
 * Two calls: `/api/whatsapp/media/upload-url` decides where the file
 * may go and signs one upload for that path, then the bytes are PUT
 * straight to Supabase Storage. Nothing large crosses a serverless
 * function, which caps a request body at 4.5 MB — below every limit
 * the attach sheet offers, and refused at the edge as a dropped
 * connection rather than an error the agent can read.
 */
export async function uploadChatMedia(file: {
  uri: string;
  name: string;
  mimeType: string;
}): Promise<StagedMedia> {
  const size = await localFileSize(file.uri);

  // Checked here as well as at the route so an oversized pick costs
  // nothing — the refusal names the cap it broke either way.
  const rejection = attachmentRejection(file.mimeType, size);
  if (rejection) throw new ApiError(415, rejection);

  const { data } = await apiFetch<{ data: SignedChatUpload }>(
    '/api/whatsapp/media/upload-url',
    {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        mime_type: file.mimeType,
        size,
      }),
    }
  );

  const { upload_url, ...staged } = data;
  await putFileToSignedUrl({
    uri: file.uri,
    uploadUrl: upload_url,
    contentType: staged.mime_type,
    timeoutMs: attachmentUploadTimeoutMs(size),
  });

  return staged;
}

/**
 * Send a staged attachment — POST /api/whatsapp/send with
 * message_type 'media'. `caption` is ignored by WhatsApp on audio.
 */
export function sendMediaMessage(opts: {
  conversationId: string;
  media: StagedMedia;
  caption?: string;
  replyToMessageId?: string;
  pausesBot?: boolean;
}) {
  return apiFetch<{ success: boolean }>('/api/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify({
      conversation_id: opts.conversationId,
      message_type: 'media',
      ...(opts.pausesBot ? { pauses_bot: true } : {}),
      media_url: opts.media.media_url,
      media_kind: opts.media.media_kind,
      media_filename: opts.media.filename,
      ...(opts.caption ? { content_text: opts.caption } : {}),
      ...(opts.replyToMessageId
        ? { reply_to_message_id: opts.replyToMessageId }
        : {}),
    }),
  });
}

/**
 * Leave (or withdraw) the agent's reaction on a message — POST
 * /api/whatsapp/react. An empty `emoji` removes it; anything else
 * replaces whatever the agent had there, matching WhatsApp's own
 * one-reaction-per-person rule.
 */
export function reactToMessage(messageId: string, emoji: string) {
  return apiFetch<{ success: boolean }>('/api/whatsapp/react', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId, emoji }),
  });
}

/**
 * Send one message's text on to other contacts — POST
 * /api/whatsapp/forward. Each recipient gets it in their own thread from
 * the business number; the per-contact outcome comes back in `results`
 * so a closed 24-hour window reads differently from a failed send.
 */
export function forwardMessage(messageId: string, contactIds: string[]) {
  return apiFetch<{
    data: {
      results: {
        contact_id: string;
        name: string;
        sent: boolean;
        window_closed?: boolean;
        error?: string;
      }[];
    };
  }>('/api/whatsapp/forward', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId, contact_ids: contactIds }),
  });
}

/**
 * Template send — same body the web thread posts
 * (message-thread.tsx): positional body values in template_params,
 * the rendered text in content_text for the local bubble.
 */
export function sendTemplateMessage(opts: {
  conversationId: string;
  templateName: string;
  templateLanguage: string;
  bodyParams: string[];
  renderedText: string;
  pausesBot?: boolean;
}) {
  return apiFetch<{ message?: unknown; error?: string }>('/api/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify({
      conversation_id: opts.conversationId,
      message_type: 'template',
      ...(opts.pausesBot ? { pauses_bot: true } : {}),
      template_name: opts.templateName,
      template_language: opts.templateLanguage,
      template_params: opts.bodyParams,
      template_message_params: { body: opts.bodyParams },
      content_text: opts.renderedText,
    }),
  });
}
