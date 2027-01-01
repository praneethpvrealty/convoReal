// ============================================================
// "Sir can I get images  images"
//
// A buyer asking for the photos of the listing they were just sent.
// Nothing routed it: it is not question-shaped (no "?", it opens with
// "Sir"), it carries no property type or budget, and it numbers no
// shortlist entry — so the qualification ladder claimed it and replied
// "what kind of property are you looking for?", restarting the intake
// of a buyer who was already reading a listing. The photos went out by
// hand, eight minutes later, from an agent who noticed.
//
// Deterministic, like requestsHumanContact and for the same reason:
// whether a listing's own photos are sent is too cheap to pay an
// intent call for and too important to leave to one. Only the public
// `images` array ever travels — private_images and gated photos stay
// behind their proxy no matter how the request is worded.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  checkListingBeforeSend,
  listingForBuyer,
  type ListingSendCheck,
  withheldListing,
} from '@/lib/moderation/listing-hold';
import { sendWhatsAppMessageAndPersist } from '@/lib/whatsapp/meta-api-dispatcher';
import { accountPropertyShowcaseUrl } from '@/lib/showcase/account-showcase-url';
import { unavailableListingReply } from '@/lib/inventory/listing-status';
import { replyListingUnavailableOnce } from '@/lib/whatsapp/inbound/unavailable-listing-reply';

/** Photos per listing in one reply. WhatsApp renders each as its own
 *  bubble, so a full gallery would bury the conversation; the closing
 *  text links the rest. Halved when the buyer asked about several
 *  listings at once, for the same reason. */
const PHOTOS_SINGLE_SUBJECT = 4;
const PHOTOS_PER_SUBJECT_MULTI = 2;

/** How many of a listing's photos this reply carries. Exported so the
 *  dev simulator previews the real count rather than its own guess. */
export function plannedPhotoCount(
  imageCount: number,
  subjectCount: number
): number {
  const perSubject =
    subjectCount === 1 ? PHOTOS_SINGLE_SUBJECT : PHOTOS_PER_SUBJECT_MULTI;
  return Math.min(Math.max(imageCount, 0), perSubject);
}

const MEDIA_NOUN = 'photos?|pics?|pix|pictures?|images?|imgs?|videos?|snaps?';

/** A request verb with a media noun within reach of it — "can I get
 *  images", "send pics of the villa", "want to see more photos". */
const MEDIA_REQUEST = new RegExp(
  `\\b(send|share|get|see|view|show|forward|provide|need|want|waiting for|any|some|more|few)\\b[^.?!\\n]{0,40}?\\b(${MEDIA_NOUN})\\b`,
  'i'
);

/** The whole message is the ask — "Photos?", "pics please". */
const BARE_MEDIA_MESSAGE = new RegExp(
  `^\\s*(?:please\\s+|pls\\s+|plz\\s+|sir\\s+)*(?:${MEDIA_NOUN})\\s*(?:please|pls|plz)?\\s*[?.!\\s]*$`,
  'i'
);

/** The sender offering media, not asking for it — "I want to add
 *  photos", "uploaded the pics". Owner intake owns those messages. */
const PROVIDING_MEDIA =
  /\b(add|adding|added|upload|uploading|uploaded|attach|attaching|attached)\b/i;

const VIDEO_ASK = /\b(videos?|walk ?through)\b/i;

/**
 * True when the message asks to be sent a listing's photos or video.
 */
export function requestsPropertyPhotos(text?: string | null): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  if (PROVIDING_MEDIA.test(t)) return false;
  return MEDIA_REQUEST.test(t) || BARE_MEDIA_MESSAGE.test(t);
}

/**
 * What the lead hears when the photos cannot be sent — no listing
 * pinned to the thread, or a gallery the confidential switch emptied.
 * Same obligation as HANDOVER_TEXT: only the handover branch may send
 * it, because that is what tells an agent the photos are now owed.
 */
export function photoHandoverText(title?: string | null): string {
  return title
    ? `Let me get the photos of *${title}* from the team — I'll send them right across.`
    : "Let me get those photos from the team — I'll send them right across.";
}

export function isPhotoHandoverText(text: string | null | undefined): boolean {
  const t = text ?? '';
  const [head, tail] = photoHandoverText('\u0000').split('\u0000');
  return (
    t === photoHandoverText(null) ||
    (t.length > head.length + tail.length &&
      t.startsWith(head) &&
      t.endsWith(tail))
  );
}

export interface PhotoReplyPart {
  title: string | null;
  sent: number;
  total: number;
  url: string;
}

/**
 * The text that follows the photos, closing with the showcase link —
 * the gallery holds what the reply left out, and the link is attributed
 * to this contact the same way every other share is.
 */
export function buildPhotoReplyText(parts: PhotoReplyPart[]): string {
  const invite = 'Want a site visit or more details? Just reply here.';

  if (parts.length === 1) {
    const p = parts[0];
    const name = p.title ? `*${p.title}*` : 'the property';
    const opener =
      p.sent === 1
        ? `Here's a photo of ${name} 👆`
        : `Here are the photos of ${name} 👆`;
    const link =
      p.total > p.sent
        ? `All ${p.total} photos and full details: ${p.url}`
        : `Full details here: ${p.url}`;
    return [opener, link, '', invite].join('\n');
  }

  const lines = parts.map(
    (p) => `${p.title ? `*${p.title}*` : 'Property'}: ${p.url}`
  );
  return ['Here are the photos 👆', '', ...lines, '', invite].join('\n');
}

interface PhotoSubjectRow {
  id: string;
  title: string | null;
  status: string | null;
  listing_type: string | null;
  images: string[] | null;
  property_code: string | null;
  video_url: string | null;
  video_status: string | null;
}

export interface SendSubjectPhotosArgs {
  db: SupabaseClient;
  accountId: string;
  userId?: string | null;
  contactId: string;
  conversationId: string;
  /** Already resolved by questionSubjectProperties — the shortlist
   *  numbers the buyer used, or the share ledger. */
  propertyIds: string[];
  requestText: string;
}

const isWithdrawn = (check: ListingSendCheck) =>
  check === 'hidden' || check === 'gone';

/**
 * Sends the subjects' own photos, then one closing text with the
 * gallery link. A subject that has left the market gets the regret
 * instead of its photos, and so does one hidden or deleted partway: it
 * is checked before every message. Returns false when nothing could be
 * sent — no subject, no public images, or every send failed — so the
 * caller falls back to a handover instead of leaving the buyer
 * unanswered.
 */
export async function sendSubjectPhotos(
  args: SendSubjectPhotosArgs
): Promise<'photos' | 'regret' | false> {
  const { db, accountId, userId, contactId, conversationId, propertyIds } =
    args;
  if (propertyIds.length === 0) return false;

  const { data } = await db
    .from('properties')
    .select(
      'id, title, status, listing_type, images, property_code, video_url, video_status, moderation_hold_at'
    )
    .eq('account_id', accountId)
    .in('id', propertyIds);

  const rows = propertyIds
    .map((id) => ((data ?? []) as PhotoSubjectRow[]).find((r) => r.id === id))
    .filter((r): r is PhotoSubjectRow => !!r)
    .map(listingForBuyer);
  if (rows.length === 0) return false;

  const wantsVideo = VIDEO_ASK.test(args.requestText);
  const parts: { row: PhotoSubjectRow; part: PhotoReplyPart }[] = [];
  const check = (row: PhotoSubjectRow) =>
    checkListingBeforeSend(db, accountId, row.id);
  let regretted = 0;
  const regret = async (property: PhotoSubjectRow) => {
    const outcome = await replyListingUnavailableOnce({
      db,
      accountId,
      userId,
      contactId,
      conversationId,
      property,
    });
    // Never its photos, whichever way the regret went; a regret that
    // failed leaves the request unanswered, so the handover covers it.
    if (outcome && outcome !== 'failed') regretted += 1;
  };

  for (const row of rows) {
    // A listing that has left the market is not photographed on
    // request: the lead hears it is not available instead, once.
    if (unavailableListingReply(null, row.title, row.status)) {
      await regret(row);
      continue;
    }
    const images = (row.images ?? []).filter((u) => u && u.trim().length > 0);
    const perSubject = plannedPhotoCount(images.length, rows.length);
    const media: {
      mediaKind: 'image' | 'video';
      mediaLink: string;
      mediaCaption?: string;
    }[] = images.slice(0, perSubject).map((image, i) => ({
      mediaKind: 'image',
      mediaLink: image,
      mediaCaption: i === 0 && row.title ? `📸 *${row.title}*` : undefined,
    }));
    if (wantsVideo && row.video_url && row.video_status === 'ready') {
      media.push({
        mediaKind: 'video',
        mediaLink: row.video_url,
        mediaCaption: row.title ? `🎬 *${row.title}*` : undefined,
      });
    }

    let sent = 0;
    let latest: ListingSendCheck = 'ok';
    for (const item of media) {
      latest = await check(row);
      if (latest !== 'ok') break;
      const res = await sendWhatsAppMessageAndPersist({
        accountId,
        userId,
        contactId,
        conversationId,
        kind: 'media',
        ...item,
        senderType: 'bot',
      });
      if (res.success && item.mediaKind === 'image') sent += 1;
    }

    if (isWithdrawn(latest)) {
      await regret(withheldListing(row));
    } else if (sent > 0) {
      parts.push({
        row,
        part: {
          title: row.title,
          sent,
          total: images.length,
          url: await accountPropertyShowcaseUrl(db, accountId, row, contactId),
        },
      });
    }
  }

  const checks = await Promise.all(parts.map(({ row }) => check(row)));
  const named = parts.filter((_, i) => checks[i] === 'ok');
  if (named.length > 0) {
    await sendWhatsAppMessageAndPersist({
      accountId,
      userId,
      contactId,
      conversationId,
      kind: 'text',
      text: buildPhotoReplyText(named.map(({ part }) => part)),
      senderType: 'bot',
    });
  }
  for (const [i, { row }] of parts.entries()) {
    if (isWithdrawn(checks[i])) await regret(withheldListing(row));
  }

  if (named.length > 0 || checks.includes('unread')) return 'photos';
  return regretted > 0 ? 'regret' : false;
}
