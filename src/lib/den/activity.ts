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
  buyerIds: Set<string>
): number {
  return appointments.filter((a) =>
    [a.contact_id, ...(a.contact_ids ?? [])].some(
      (id) => id !== null && buyerIds.has(id)
    )
  ).length;
}

const CONTACT_CHUNK = 200;

async function loadBuyerContactIds(
  db: Db,
  accountId: string,
  ids: string[]
): Promise<Set<string>> {
  const buyers = new Set<string>();
  for (let i = 0; i < ids.length; i += CONTACT_CHUNK) {
    const { data, error } = await db
      .from('contacts')
      .select('id, classification, is_merged')
      .eq('account_id', accountId)
      .in('id', ids.slice(i, i + CONTACT_CHUNK));
    if (error) throw error;
    for (const c of (data ?? []) as {
      id: string;
      classification: string | null;
      is_merged: boolean | null;
    }[]) {
      if (c.classification !== 'Agent' && !c.is_merged) buyers.add(c.id);
    }
  }
  return buyers;
}

async function loadCompletedVisits(
  db: Db,
  accountId: string,
  propertyId: string,
  ownerContactId: string | null
): Promise<number> {
  const appointments: {
    contact_id: string | null;
    contact_ids: string[] | null;
  }[] = [];
  for (let page = 0; page < ACTIVITY_MAX_PAGES; page += 1) {
    const from = page * ACTIVITY_PAGE_SIZE;
    const { data, error } = await db
      .from('appointments')
      .select('contact_id, contact_ids')
      .eq('account_id', accountId)
      .eq('property_id', propertyId)
      .eq('status', 'completed')
      .in('event_type', ['site_visit', 'meeting'])
      .is('archived_at', null)
      .order('id')
      .range(from, from + ACTIVITY_PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as {
      contact_id: string | null;
      contact_ids: string[] | null;
    }[];
    appointments.push(...batch);
    if (batch.length < ACTIVITY_PAGE_SIZE) break;
  }
  const participantIds = Array.from(
    new Set(
      appointments.flatMap((a) =>
        [a.contact_id, ...(a.contact_ids ?? [])].filter(
          (id): id is string => Boolean(id) && id !== ownerContactId
        )
      )
    )
  );
  if (participantIds.length === 0) return 0;
  const buyerIds = await loadBuyerContactIds(db, accountId, participantIds);
  return countCompletedVisits(appointments, buyerIds);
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
