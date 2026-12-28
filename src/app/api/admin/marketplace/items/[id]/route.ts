import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  refreshMarketplaceItemSnapshot,
  setMarketplaceItemPublished,
} from '@/lib/marketplace/admin';
import {
  ITEM_CURRENCY_ERROR,
  ITEM_PRICE_ERROR,
  TEMPLATE_PRICE_ERROR,
  isItemCurrency,
  isItemPrice,
} from '@/lib/marketplace/price';

/**
 * PATCH /api/admin/marketplace/items/[id]
 * DELETE /api/admin/marketplace/items/[id]
 *
 * Super-admin only. PATCH can update metadata, price, or published state.
 * DELETE removes the marketplace item and its snapshot; copied flows in
 * accounts are left untouched.
 */

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = (await request.json().catch(() => null)) as {
    name?: string;
    description?: string | null;
    icon?: string | null;
    price_cents?: number;
    currency?: string;
    published?: boolean;
    refresh_snapshot?: boolean;
  } | null;
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (body.price_cents !== undefined && !isItemPrice(body.price_cents)) {
    return NextResponse.json({ error: ITEM_PRICE_ERROR }, { status: 400 });
  }
  if (body.currency !== undefined && !isItemCurrency(body.currency)) {
    return NextResponse.json({ error: ITEM_CURRENCY_ERROR }, { status: 400 });
  }

  const admin = supabaseAdmin();

  try {
    if (body.price_cents || body.published) {
      const { data: current, error } = await admin
        .from('marketplace_items')
        .select('source_type, price_cents')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      if (
        current?.source_type === 'template' &&
        (body.price_cents ?? current.price_cents) > 0
      ) {
        return NextResponse.json(
          { error: TEMPLATE_PRICE_ERROR },
          { status: 400 }
        );
      }
    }

    if (body.refresh_snapshot) {
      await refreshMarketplaceItemSnapshot(admin, id);
    }

    const updates: Record<string, unknown> = {};
    if (body.name !== undefined) updates.name = body.name.trim();
    if (body.description !== undefined) updates.description = body.description;
    if (body.icon !== undefined) updates.icon = body.icon;
    if (body.price_cents !== undefined) updates.price_cents = body.price_cents;
    if (body.currency !== undefined) updates.currency = body.currency;

    if (Object.keys(updates).length > 0) {
      const { error } = await admin
        .from('marketplace_items')
        .update(updates)
        .eq('id', id);
      if (error) throw error;
    }

    if (body.published !== undefined) {
      await setMarketplaceItemPublished(admin, id, body.published);
    }

    const { data: item, error } = await admin
      .from('marketplace_items')
      .select('*')
      .eq('id', id)
      .single();
    if (error || !item) {
      return NextResponse.json(
        { error: error?.message ?? 'Not found' },
        { status: 404 }
      );
    }
    return NextResponse.json({ item });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Update failed';
    console.error('[admin/marketplace/items/[id]] PATCH error:', err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const admin = supabaseAdmin();
  const { error } = await admin.from('marketplace_items').delete().eq('id', id);
  if (error) {
    console.error('[admin/marketplace/items/[id]] DELETE error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
