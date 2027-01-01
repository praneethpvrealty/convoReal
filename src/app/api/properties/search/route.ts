import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { listProperties } from '@/lib/inventory/list-properties';
import { nearSearchParams } from '@/lib/inventory/near-search-request';

// POST /api/properties/search
// The listings around a position, read from the body so the position is in
// no URL. A rejected body is never logged or echoed: a JSON parse error
// quotes the text it failed on.
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('viewer');
    const params = nearSearchParams(await request.json().catch(() => null));
    if (!params) {
      return NextResponse.json(
        { error: 'A near search needs a valid position' },
        { status: 400 }
      );
    }
    return await listProperties(ctx, params, request.headers);
  } catch (err) {
    return toErrorResponse(err);
  }
}
