import { NextResponse, type NextRequest } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import { listingShareText } from '@/lib/copilot/live/listing-share-text';
import {
  LIVE_SHARE_CONTACT_GONE,
  LIVE_SHARE_MAX_TITLE_CHARS,
  readLiveShareContactId,
  readLiveShareListingIds,
} from '@/lib/copilot/live/share-text';
import {
  DO_NOT_CONTACT_BLOCKED_MESSAGE,
  isDoNotContact,
} from '@/lib/contacts/do-not-contact';
import { greetingName } from '@/lib/contacts/greeting-name';
import { hasRealName } from '@/lib/inventory/share-recipients';
import { applyShowcaseScope } from '@/lib/inventory/showcase-share-scope';
import {
  shareableListings,
  trackedListingLinks,
} from '@/lib/inventory/tracked-listing-links';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

interface Recipient {
  id: string;
  name: string | null;
  phone: string | null;
  classification: string | null;
  do_not_contact: boolean | null;
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireWriteRole('agent');
    const limit = await checkRateLimit(
      `copilot-live-share:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await req.json().catch(() => null)) as {
      title?: unknown;
      ids?: unknown;
      contactId?: unknown;
    } | null;
    const ids = readLiveShareListingIds(body?.ids);
    if (!ids.length) {
      return NextResponse.json(
        { error: 'ids must be listing ids' },
        { status: 400 }
      );
    }
    const title =
      typeof body?.title === 'string'
        ? body.title.slice(0, LIVE_SHARE_MAX_TITLE_CHARS)
        : '';

    let contact: Recipient | null = null;
    if (body?.contactId != null) {
      const contactId = readLiveShareContactId(body.contactId);
      if (!contactId) {
        return NextResponse.json(
          { error: 'contactId must be a contact id' },
          { status: 400 }
        );
      }
      const { data: found, error: contactError } = await ctx.supabase
        .from('contacts')
        .select('id, name, phone, classification, do_not_contact')
        .eq('account_id', ctx.accountId)
        .eq('id', contactId)
        .maybeSingle();
      if (contactError) throw contactError;
      contact = found as Recipient | null;
      if (!contact) {
        return NextResponse.json(
          { error: LIVE_SHARE_CONTACT_GONE },
          { status: 404 }
        );
      }
      if (isDoNotContact(contact)) {
        return NextResponse.json(
          { error: DO_NOT_CONTACT_BLOCKED_MESSAGE },
          { status: 409 }
        );
      }
    }

    const { listed, withheld } = await shareableListings(ctx, ids, contact);
    const recipient = contact
      ? {
          id: contact.id,
          name: hasRealName(contact) ? greetingName(contact.name) : '',
          phone: contact.phone?.replace(/\D/g, '') || null,
        }
      : null;
    if (!listed.length) {
      return NextResponse.json({
        data: {
          shareId: null,
          allUrl: null,
          links: {},
          listings: {},
          recipient,
          withheld,
        },
      });
    }

    const { data: settings, error: settingsError } = await ctx.supabase
      .from('showcase_settings')
      .select('currency')
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (settingsError) throw settingsError;
    const currency = settings?.currency || 'INR';

    const { shareId, base, codes, links } = await trackedListingLinks(ctx, {
      listed,
      label: title,
      contactId: contact?.id,
    });
    const listings = Object.fromEntries(
      listed.map((row) => [row.id, listingShareText(row, currency)])
    );
    const allUrl =
      listed.length > 1
        ? applyShowcaseScope(base, {
            scope: 'pick',
            ids: codes,
            audience: 'client',
            shareId,
            visitorId: contact?.id,
          })
        : null;

    return NextResponse.json({
      data: {
        shareId,
        allUrl,
        links,
        listings,
        recipient,
        withheld,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
