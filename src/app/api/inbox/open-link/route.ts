import { NextResponse } from 'next/server';
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account';
import {
  INTERNAL_VIEW_PARAM,
  MEMBER_VIEW_PARAM,
} from '@/lib/pulse/internal-view';
import { mintMemberViewToken } from '@/lib/pulse/member-view';
import { isAppSiteOrigin } from '@/lib/showcase/app-origin';

function ownLink(raw: string | null): URL | null {
  try {
    const url = new URL(raw ?? '');
    if (url.protocol === 'http:') url.protocol = 'https:';
    return isAppSiteOrigin(url.origin) ? url : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount();
    const query = new URL(request.url).searchParams;
    const url = ownLink(query.get('url'));
    if (!url) {
      return NextResponse.json(
        { error: 'Invalid link', code: 'NOT_OWN_LINK' },
        { status: 400 }
      );
    }
    url.searchParams.delete('v');
    url.searchParams.set(INTERNAL_VIEW_PARAM, '1');
    url.searchParams.set(MEMBER_VIEW_PARAM, mintMemberViewToken(accountId));
    return query.get('format') === 'json'
      ? NextResponse.json({ data: { url: url.toString() } })
      : NextResponse.redirect(url);
  } catch (err) {
    return toErrorResponse(err);
  }
}
