// Tracking-aware actions behind the property share sheet: log an
// external (personal-WhatsApp) share on a contact's timeline, and send a
// listing through the account's own WhatsApp Business number (Meta Cloud
// API) so it lands in the shared inbox thread. The Engine send is
// template-first server-side (/api/whatsapp/share-property): free text
// inside the 24-hour window, the pre-approved `new_property_alert`
// template outside it — mirroring Match Radar. Only a missing or
// unapproved template comes back unsent.

import {
  postShareLog,
  type ShareLogResponse,
} from '@shared/lib/inventory/share-log-request';
import {
  lastSharedAt,
  recentShareFilter,
  recentShareRefusal,
  recentShareSince,
} from '@shared/lib/inventory/recent-share';

import { apiFetch, ApiError, isRateLimited, isTimeout } from '@/lib/api';
import { whenAppActive } from '@/lib/app-foreground';
import { currentUserId, ensureProfile } from '@/lib/auth-store';
import { supabase } from '@/lib/supabase';
import type { Contact, Property } from '@/lib/types';

/** Record an external share on the contact's timeline — a contact note
 *  plus last-contacted, mirroring the web's log-external-share dialog —
 *  and on the property share ledger, which is what marks the recipient
 *  as already contacted on the listing's Matching Contacts list and
 *  captures the pair on their journey. The ledger goes through the same
 *  server route the web uses so the journey capture cannot be skipped.
 *  A write the route reports as failed is retried there.
 *  A share is something the agent sent, not something the contact asked
 *  about, so it never touches last_inquired_property_id ("Contacted
 *  about"). Best-effort: failures don't block the WhatsApp hand-off the
 *  caller is about to make. Resolves false when the ledger could not
 *  record the share, so the caller can say so. */
export async function logExternalShare(
  contact: Contact,
  property: Property
): Promise<boolean> {
  // The ledger needs nothing from the device: the route resolves the
  // account and the user from the session it is called with. It must
  // not wait on the profile below, which is what left a share unrecorded
  // whenever the store had not loaded one.
  // The caller hands off to WhatsApp straight after this starts, and the
  // OS suspends the app with the request in flight: the server records
  // the share but the answer never arrives. A failed round is posted
  // again once the app is back in front; the write is idempotent. The
  // agent can leave again before that answer lands too, so when no
  // round got any answer the share is settled against the database once
  // the app is in front again: it counts as recorded only when the ledger
  // has a row written since this share began and the pair is on the
  // contact's journey. An answer that names the share as failed stands.
  let answered = false;
  const postLedger = () =>
    postShareLog(
      async (body) => {
        const res = await apiFetch<ShareLogResponse>(
          '/api/properties/share-log',
          { method: 'POST', body }
        );
        answered = true;
        return res;
      },
      {
        property_id: property.id,
        recipients: [
          {
            contact_id: contact.id,
            classification: contact.classification ?? null,
          },
        ],
        channel: 'whatsapp',
      }
    );
  const startedAt = new Date(Date.now() - 5000).toISOString();
  const ledger = postLedger().then(async (first) => {
    if (first.complete) return first;
    await whenAppActive();
    const second = await postLedger();
    if (second.complete || answered) return second;
    await whenAppActive();
    const [confirmed, captured] = await Promise.all([
      recentlyConfirmedShares(property.id, [contact.id], startedAt),
      journeyHasPair(contact.id, property.id),
    ]);
    return confirmed.has(contact.id) && captured
      ? { ...second, recorded: 1, complete: true, error: null }
      : second;
  });
  const [profile, userId] = await Promise.all([
    ensureProfile(),
    currentUserId(),
  ]);
  const now = new Date().toISOString();
  const label = property.property_code
    ? `[${property.property_code}] ${property.title}`
    : property.title;
  const timeline =
    profile?.account_id && userId
      ? Promise.allSettled([
          supabase
            .from('contacts')
            // Touch settled alongside the note insert below; the note is
            // the record that matters and the caller reports on it.
            // eslint-disable-next-line convoreal/supabase-write-guard
            .update({ last_contacted_at: now })
            .eq('id', contact.id),
          supabase.from('contact_notes').insert({
            contact_id: contact.id,
            user_id: userId,
            account_id: profile.account_id,
            note_text: `📱 Shared via personal WhatsApp\n🏠 Property: ${label}`,
          }),
        ])
      : Promise.resolve();
  const [outcome] = await Promise.all([ledger, timeline]);
  return outcome.complete;
}

/**
 * One share is several Meta Cloud API round trips server-side — the
 * listing photo, then the text or the template — on top of the window
 * lookup and the ledger write. The default 20-second budget routinely
 * abandoned a send that was still in flight, so the agent saw "the
 * server did not respond" for a message WhatsApp went on to deliver.
 */
const SHARE_TIMEOUT_MS = 60_000;

/** How many shares are in flight at once during a fan-out. Sequential
 *  sends put a 30-contact list minutes away from a verdict; the account
 *  is a single WhatsApp number, so this stays small enough not to race
 *  Meta's own per-number pacing. */
const SHARE_CONCURRENCY = 4;

/** Longest a rate-limited share waits for its window to reset before
 *  giving up. The limiter's window is a minute, so one wait covers it. */
const MAX_RETRY_WAIT_MS = 70_000;

/** Small pause before retrying a transient fan-out failure. This gives
 *  the first request time to finish server-side and write its share ledger
 *  before we decide whether a retry is actually needed. */
const TRANSIENT_RETRY_DELAY_MS = 1500;

export interface ShareFanoutProgress {
  done: number;
  total: number;
  retrying: number;
}

export function shareProgressLabel(progress: ShareFanoutProgress): string {
  if (progress.retrying > 0)
    return `Retrying ${progress.retrying} that did not go through…`;
  if (progress.done >= progress.total)
    return `Confirming ${progress.total} sends…`;
  return `Sending ${progress.done} of ${progress.total}…`;
}

export interface EngineSendOutcome {
  sent: boolean;
  conversationId?: string;
  /** How it was delivered: the composed free text (window open) or the
   *  pre-approved property template (window closed). */
  channel?: 'freeform' | 'template';
  /** Set when the window is closed and no APPROVED property template
   *  exists — 'NONE' (never submitted) or Meta's status (e.g.
   *  'PENDING', 'REJECTED'). The thread's template picker remains the
   *  manual fallback. */
  templateStatus?: string;
  error?: string;
  /** The request was abandoned before the server answered. Nothing is
   *  known about the send — it may well have gone out — so this is
   *  reported apart from a refusal the server actually returned. */
  timedOut?: boolean;
  /** Seconds until the send rate limit resets. Set only on the first
   *  attempt — a retried share reports its real verdict. */
  rateLimitedFor?: number;
  /** The server held the send back because this contact already got the
   *  listing in the last 24 hours; resend with confirmResend. Empty when
   *  the refusal did not say when. */
  recentlySharedAt?: string;
}

/** Send a property share through the account's WhatsApp Business number
 *  so it's logged in the shared inbox thread. Window detection and the
 *  template fallback happen server-side; the composed message is used
 *  as-is when free text is allowed. */
export async function sendPropertyViaEngine(
  contact: Contact,
  property: Property,
  message: string,
  headerImage?: string | null,
  confirmResend = false
): Promise<EngineSendOutcome> {
  const outcome = await attemptShare(
    contact,
    property,
    message,
    headerImage,
    confirmResend
  );
  // A 429 is the server asking us to wait, not a share that failed.
  // Reporting it as one is what turned a 31-contact fan-out into 30
  // "could not send" lines for messages that were never attempted.
  if (!outcome.rateLimitedFor) return outcome;
  const wait = Math.min(outcome.rateLimitedFor * 1000, MAX_RETRY_WAIT_MS);
  await new Promise((resolve) => setTimeout(resolve, wait));
  return attemptShare(contact, property, message, headerImage, confirmResend);
}

async function attemptShare(
  contact: Contact,
  property: Property,
  message: string,
  headerImage: string | null | undefined,
  confirmResend: boolean
): Promise<EngineSendOutcome> {
  try {
    const res = await apiFetch<{
      data: {
        sent: boolean;
        channel?: 'freeform' | 'template';
        conversation_id?: string | null;
        template_status?: string;
      };
    }>('/api/whatsapp/share-property', {
      method: 'POST',
      timeoutMs: SHARE_TIMEOUT_MS,
      body: JSON.stringify({
        contact_id: contact.id,
        property_id: property.id,
        message,
        ...(headerImage ? { header_image: headerImage } : {}),
        ...(confirmResend ? { confirm_resend: true } : {}),
      }),
    });
    const d = res.data;
    return {
      sent: d.sent,
      channel: d.channel,
      conversationId: d.conversation_id ?? undefined,
      ...(d.sent ? {} : { templateStatus: d.template_status ?? 'NONE' }),
    };
  } catch (e) {
    const refusal =
      e instanceof ApiError ? recentShareRefusal(e.code, e.data) : null;
    if (refusal) {
      return {
        sent: false,
        recentlySharedAt: refusal.sharedAt ?? '',
        error: e instanceof Error ? e.message : 'Already sent',
      };
    }
    return {
      sent: false,
      ...(isTimeout(e) ? { timedOut: true } : {}),
      ...(isRateLimited(e)
        ? { rateLimitedFor: (e as ApiError).retryAfterSeconds ?? 60 }
        : {}),
      error:
        e instanceof ApiError ? e.message : 'Failed to send WhatsApp message',
    };
  }
}

async function journeyHasPair(
  contactId: string,
  propertyId: string
): Promise<boolean> {
  const accountId = (await ensureProfile())?.account_id;
  if (!accountId) return false;
  const { data, error } = await supabase
    .from('journey_items')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('property_id', propertyId)
    .limit(1)
    .maybeSingle();
  return !error && Boolean(data);
}

async function recentlyConfirmedShares(
  propertyId: string,
  contactIds: string[],
  sinceIso: string
): Promise<Set<string>> {
  const accountId = (await ensureProfile())?.account_id;
  if (!accountId || contactIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from('property_shares')
    .select('contact_id')
    .eq('account_id', accountId)
    .eq('property_id', propertyId)
    .in('contact_id', contactIds)
    .or(recentShareFilter(sinceIso));
  if (error) return new Set();
  return new Set((data ?? []).map((row) => row.contact_id as string));
}

/**
 * Fan a share out to many contacts, a few at a time, reporting each
 * recipient's own verdict as it lands. Every contact gets their own
 * 24-hour-window check server-side, so a closed window for one must not
 * read as a failure for the rest.
 *
 * A mobile request can lose its HTTP response after WhatsApp has already
 * accepted the message. The server writes `property_shares` only after a
 * confirmed send, so reconcile against that ledger before calling anyone
 * failed. Truly transient failures get one safe retry only when no ledger
 * row exists, then are reconciled again. This avoids both false failures
 * and duplicate sends.
 *
 * `onProgress` reports the retries as their own phase: the count of
 * first attempts is complete by then, and "Sending 18 of 18" held for
 * the length of every retry read as a send that had hung.
 */
export async function sendPropertyViaEngineMany(
  contacts: Contact[],
  property: Property,
  messageFor: (contact: Contact) => string,
  onProgress?: (done: number, total: number, retrying: number) => void,
  headerImage?: string | null,
  confirmResend = false
): Promise<Map<string, EngineSendOutcome>> {
  const outcomes = new Map<string, EngineSendOutcome>();
  const startedAt = new Date(Date.now() - 5000).toISOString();
  const sendAll = async (batch: Contact[], onSettled: () => void) => {
    let next = 0;
    const worker = async () => {
      while (next < batch.length) {
        const contact = batch[next++];
        outcomes.set(
          contact.id,
          await sendPropertyViaEngine(
            contact,
            property,
            messageFor(contact),
            headerImage,
            confirmResend
          )
        );
        onSettled();
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(SHARE_CONCURRENCY, batch.length) }, worker)
    );
  };
  let done = 0;
  await sendAll(contacts, () => onProgress?.(++done, contacts.length, 0));

  const contactIds = contacts.map((contact) => contact.id);
  const firstConfirmed = await recentlyConfirmedShares(
    property.id,
    contactIds,
    startedAt
  );
  for (const id of firstConfirmed) {
    const previous = outcomes.get(id);
    if (!previous?.sent)
      outcomes.set(id, { ...previous, sent: true, timedOut: false });
  }

  const retryable = contacts.filter((contact) => {
    const outcome = outcomes.get(contact.id);
    return (
      outcome &&
      !outcome.sent &&
      !outcome.templateStatus &&
      outcome.recentlySharedAt === undefined
    );
  });
  if (retryable.length > 0) {
    await new Promise((resolve) =>
      setTimeout(resolve, TRANSIENT_RETRY_DELAY_MS)
    );
    const confirmedBeforeRetry = await recentlyConfirmedShares(
      property.id,
      retryable.map((contact) => contact.id),
      startedAt
    );
    const unconfirmed = retryable.filter((contact) => {
      if (!confirmedBeforeRetry.has(contact.id)) return true;
      const previous = outcomes.get(contact.id);
      outcomes.set(contact.id, { ...previous, sent: true, timedOut: false });
      return false;
    });
    let left = unconfirmed.length;
    if (left > 0) onProgress?.(contacts.length, contacts.length, left);
    await sendAll(unconfirmed, () => {
      if (--left > 0) onProgress?.(contacts.length, contacts.length, left);
    });
  }

  const finalConfirmed = await recentlyConfirmedShares(
    property.id,
    contactIds,
    startedAt
  );
  for (const id of finalConfirmed) {
    const previous = outcomes.get(id);
    if (!previous?.sent)
      outcomes.set(id, { ...previous, sent: true, timedOut: false });
  }

  return outcomes;
}

/** What a recipient outside the 24-hour window will receive: the
 *  listing template the server would pick, rendered with the same
 *  params, and the listing's own photos the agent may lead with. */
export interface SharePropertyPreview {
  template: {
    name: string;
    label: string;
    language: string;
    header_type: string | null;
  } | null;
  template_status: string;
  preview: string | null;
  unsent_reason: string | null;
  images: string[];
}

export async function fetchSharePropertyPreview(
  propertyId: string,
  contactId?: string | null
): Promise<SharePropertyPreview> {
  const query = new URLSearchParams({ property_id: propertyId });
  if (contactId) query.set('contact_id', contactId);
  const res = await apiFetch<{ data: SharePropertyPreview }>(
    `/api/whatsapp/share-property/preview?${query.toString()}`
  );
  return res.data;
}

/** When this contact last got the listing inside the duplicate window,
 *  ISO, or null. Asked before a single send, so a recent duplicate is
 *  confirmed before the agent is taken to the thread. */
export async function recentShareFor(
  contactId: string,
  propertyId: string
): Promise<string | null> {
  const accountId = (await ensureProfile())?.account_id;
  if (!accountId) return null;
  const { data, error } = await supabase
    .from('property_shares')
    .select('created_at, last_shared_at')
    .eq('account_id', accountId)
    .eq('property_id', propertyId)
    .eq('contact_id', contactId)
    .or(recentShareFilter(recentShareSince()))
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return lastSharedAt(data);
}
