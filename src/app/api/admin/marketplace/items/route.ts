import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { requirePlatformAdmin } from '@/lib/auth/platform-admin';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  createMarketplaceItemSnapshot,
  listMarketplaceTemplateSources,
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
 * GET /api/admin/marketplace/items
 * POST /api/admin/marketplace/items
 *
 * Super-admin only. GET returns the marketplace catalog plus available
 * template sources. POST snapshots a template or flow into a new item.
 */

export async function GET() {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const admin = supabaseAdmin();

  const { data: items, error } = await admin
    .from('marketplace_items')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('[admin/marketplace/items] GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const itemIds = (items ?? []).map((i) => i.id);
  const [{ data: nodes }, { data: stats }] = await Promise.all([
    itemIds.length > 0
      ? admin
          .from('marketplace_item_nodes')
          .select('marketplace_item_id')
          .in('marketplace_item_id', itemIds)
      : Promise.resolve({ data: [] as { marketplace_item_id: string }[] }),
    admin
      .from('account_marketplace_items')
      .select('marketplace_item_id, status'),
  ]);

  const nodeCounts = new Map<string, number>();
  for (const n of nodes ?? []) {
    nodeCounts.set(
      n.marketplace_item_id,
      (nodeCounts.get(n.marketplace_item_id) ?? 0) + 1
    );
  }

  const countsByItem = new Map<
    string,
    { provisioned: number; purchased: number; enabled: number }
  >();
  for (const row of stats ?? []) {
    const cur = countsByItem.get(row.marketplace_item_id) ?? {
      provisioned: 0,
      purchased: 0,
      enabled: 0,
    };
    if (row.status === 'provisioned') cur.provisioned += 1;
    if (row.status === 'purchased') cur.purchased += 1;
    if (row.status === 'enabled') cur.enabled += 1;
    countsByItem.set(row.marketplace_item_id, cur);
  }

  return NextResponse.json({
    items: (items ?? []).map((item) => ({
      ...item,
      node_count: nodeCounts.get(item.id) ?? 0,
      stats: countsByItem.get(item.id) ?? {
        provisioned: 0,
        purchased: 0,
        enabled: 0,
      },
    })),
    templateSources: listMarketplaceTemplateSources(),
  });
}

export async function POST(request: Request) {
  let guard: { userId: string };
  try {
    guard = await requirePlatformAdmin();
  } catch (err) {
    return toErrorResponse(err);
  }

  const body = (await request.json().catch(() => null)) as {
    source_type?: 'template' | 'flow';
    source_id?: string;
    name?: string;
    description?: string | null;
    icon?: string | null;
    price_cents?: number;
    currency?: string;
    published?: boolean;
  } | null;
  if (!body?.source_type || !body?.source_id) {
    return NextResponse.json(
      { error: 'source_type and source_id are required' },
      { status: 400 }
    );
  }
  const { price_cents: priceCents = 0 } = body;
  if (!isItemPrice(priceCents)) {
    return NextResponse.json({ error: ITEM_PRICE_ERROR }, { status: 400 });
  }
  if (body.source_type === 'template' && priceCents > 0) {
    return NextResponse.json({ error: TEMPLATE_PRICE_ERROR }, { status: 400 });
  }
  const currency = body.currency ?? 'INR';
  if (!isItemCurrency(currency)) {
    return NextResponse.json({ error: ITEM_CURRENCY_ERROR }, { status: 400 });
  }

  const admin = supabaseAdmin();
  try {
    const itemId = await createMarketplaceItemSnapshot(
      admin,
      {
        source_type: body.source_type,
        source_id: body.source_id,
        name: body.name ?? '',
        description: body.description,
        icon: body.icon,
        price_cents: priceCents,
        currency,
      },
      guard.userId
    );

    if (body.published) {
      await setMarketplaceItemPublished(admin, itemId, true);
    }

    const { data: item } = await admin
      .from('marketplace_items')
      .select('*')
      .eq('id', itemId)
      .single();
    return NextResponse.json({ item }, { status: 201 });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : 'Failed to create marketplace item';
    console.error('[admin/marketplace/items] POST error:', err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
