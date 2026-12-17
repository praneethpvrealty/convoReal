import { denAdmin, type DenContext } from './auth';
import { loadOwnedProperty } from './properties';
import {
  buildOwnerActivityReport,
  type BuyerActivityRow,
  type OwnerActivityResponse,
} from './activity-view';

export const ACTIVITY_PAGE_SIZE = 1000;
export const ACTIVITY_MAX_PAGES = 5;

type Db = ReturnType<typeof denAdmin>;

async function loadBuyerRows(
  db: Db,
  accountId: string,
  propertyId: string
): Promise<BuyerActivityRow[]> {
  const rows: BuyerActivityRow[] = [];
  for (let page = 0; page < ACTIVITY_MAX_PAGES; page += 1) {
    const from = page * ACTIVITY_PAGE_SIZE;
    const { data, error } = await db
      .rpc('den_property_buyer_activity', {
        p_account_id: accountId,
        p_property_id: propertyId,
      })
      .range(from, from + ACTIVITY_PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as BuyerActivityRow[];
    rows.push(...batch);
    if (batch.length < ACTIVITY_PAGE_SIZE) break;
  }
  return rows;
}

export function countCompletedVisits(
  appointments: { contact_id: string | null; contact_ids: string[] | null }[],
  ownerContactId: string | null
): number {
  return appointments.filter((a) =>
    [a.contact_id, ...(a.contact_ids ?? [])].some(
      (id) => id && id !== ownerContactId
    )
  ).length;
}

async function loadCompletedVisits(
  db: Db,
  accountId: string,
  propertyId: string,
  ownerContactId: string | null
): Promise<number> {
  const { data, error } = await db
    .from('appointments')
    .select('contact_id, contact_ids')
    .eq('account_id', accountId)
    .eq('property_id', propertyId)
    .eq('status', 'completed')
    .in('event_type', ['site_visit', 'meeting'])
    .is('archived_at', null)
    .limit(1000);
  if (error) throw error;
  return countCompletedVisits(
    (data ?? []) as {
      contact_id: string | null;
      contact_ids: string[] | null;
    }[],
    ownerContactId
  );
}

export async function loadOwnerBuyerActivity(
  ctx: DenContext,
  propertyId: string
): Promise<OwnerActivityResponse | null> {
  const property = await loadOwnedProperty(ctx, propertyId);
  if (!property) return null;
  const accountId = property.account_id as string;
  const ownerContactId = (property.owner_contact_id as string | null) ?? null;
  const agencyName =
    ctx.links.find((l) => l.accountId === accountId)?.agencyName ?? null;

  const db = denAdmin();
  const { data: account, error: accountError } = await db
    .from('accounts')
    .select('owner_activity_report')
    .eq('id', accountId)
    .maybeSingle();
  if (accountError) throw accountError;
  if (!account || account.owner_activity_report === false) {
    return { enabled: false, agency_name: agencyName };
  }

  const [rows, visits, anonymous] = await Promise.all([
    loadBuyerRows(db, accountId, propertyId),
    loadCompletedVisits(db, accountId, propertyId, ownerContactId),
    db
      .from('showcase_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('property_id', propertyId)
      .eq('event_type', 'view_property')
      .is('contact_id', null),
  ]);
  if (anonymous.error) throw anonymous.error;

  return buildOwnerActivityReport(rows, anonymous.count ?? 0, visits);
}
