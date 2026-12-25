import { NextResponse, type NextRequest } from 'next/server';
import { requireWriteRole, toErrorResponse } from '@/lib/auth/account';
import {
  LISTING_SHARE_TEXT_COLUMNS,
  listingShareText,
} from '@/lib/copilot/live/listing-share-text';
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
import { withheldFromCoBrokers } from '@/lib/inventory/showcase-audience';
import { mintShowcaseShareLink } from '@/lib/inventory/showcase-share-mint';
import {
  applyShowcaseScope,
  withShowcaseVisitor,
} from '@/lib/inventory/showcase-share-scope';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { propertyShowcaseUrl } from '@/lib/share-message-builder';
import { accountShowcaseBase } from '@/lib/showcase/account-showcase-url';
import { isListedOnShowcase } from '@/lib/showcase/listed-statuses';
import type { Property } from '@/types';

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

    const { data, error } = await ctx.supabase
      .from('properties')
      .select(
        `id, is_published, showcase_audience, ${LISTING_SHARE_TEXT_COLUMNS}`
      )
      .eq('account_id', ctx.accountId)
      .in('id', ids);
    if (error) throw error;
    const rows = (data ?? []) as unknown as Property[];
    const onShowcase = ids.flatMap((id) =>
      rows.filter((row) => row.id === id && isListedOnShowcase(row))
    );
    const held = new Set(
      withheldFromCoBrokers(onShowcase, {
        coBrokerAudience: false,
        recipients: contact ? [contact] : [],
      })
    );
    const listed = onShowcase.filter((row) => !held.has(row));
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
          withheld: held.size,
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

    const codes = listed.map((row) => row.property_code || row.id);
    const shareId = await mintShowcaseShareLink(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      pinnedIds: codes,
      label: title,
      contactId: contact?.id,
    });

    const base = await accountShowcaseBase(ctx.supabase, ctx.accountId);
    const links = Object.fromEntries(
      listed.map((row) => {
        const url = `${propertyShowcaseUrl(base, row)}&s=${shareId}`;
        return [row.id, contact ? withShowcaseVisitor(url, contact.id) : url];
      })
    );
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
        withheld: held.size,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
