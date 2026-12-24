import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  LIVE_SHARE_MAX_TITLE_CHARS,
  readLiveShareListingIds,
} from '@/lib/copilot/live/share-text';
import { mintShowcaseShareLink } from '@/lib/inventory/showcase-share-mint';
import { applyShowcaseScope } from '@/lib/inventory/showcase-share-scope';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { propertyShowcaseUrl } from '@/lib/share-message-builder';
import { accountShowcaseBase } from '@/lib/showcase/account-showcase-url';
import { isListedOnShowcase } from '@/lib/showcase/listed-statuses';

interface ListingRow {
  id: string;
  property_code: string | null;
  is_published: boolean | null;
  status: string | null;
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getCurrentAccount();
    const limit = await checkRateLimit(
      `copilot-live-share:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await req.json().catch(() => null)) as {
      title?: unknown;
      ids?: unknown;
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

    const { data, error } = await ctx.supabase
      .from('properties')
      .select('id, property_code, is_published, status')
      .eq('account_id', ctx.accountId)
      .in('id', ids);
    if (error) throw error;
    const rows = (data ?? []) as ListingRow[];
    const listed = ids.flatMap((id) =>
      rows.filter((row) => row.id === id && isListedOnShowcase(row))
    );
    if (!listed.length) {
      return NextResponse.json({
        data: { shareId: null, allUrl: null, links: {} },
      });
    }

    const codes = listed.map((row) => row.property_code || row.id);
    const shareId = await mintShowcaseShareLink(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      pinnedIds: codes,
      label: title,
    }).catch((err: unknown) => {
      console.error('[copilot-live-share] share was not recorded:', err);
      return null;
    });

    const base = await accountShowcaseBase(ctx.supabase, ctx.accountId);
    const links = Object.fromEntries(
      listed.map((row) => {
        const url = propertyShowcaseUrl(base, row);
        return [row.id, shareId ? `${url}&s=${shareId}` : url];
      })
    );
    const allUrl =
      listed.length > 1
        ? applyShowcaseScope(base, {
            scope: 'pick',
            ids: codes,
            audience: 'client',
            shareId,
          })
        : null;

    return NextResponse.json({ data: { shareId, allUrl, links } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
