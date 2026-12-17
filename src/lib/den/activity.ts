import { denAdmin, type DenContext } from './auth';
import { loadOwnedProperty } from './properties';
import {
  buildOwnerActivityReport,
  type BuyerActivityRow,
  type OwnerActivityResponse,
} from './activity-view';

export async function loadOwnerBuyerActivity(
  ctx: DenContext,
  propertyId: string
): Promise<OwnerActivityResponse | null> {
  const property = await loadOwnedProperty(ctx, propertyId);
  if (!property) return null;
  const accountId = property.account_id as string;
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

  const [activity, anonymous] = await Promise.all([
    db.rpc('den_property_buyer_activity', {
      p_account_id: accountId,
      p_property_id: propertyId,
    }),
    db
      .from('showcase_events')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .eq('property_id', propertyId)
      .eq('event_type', 'view_property')
      .is('contact_id', null),
  ]);
  if (activity.error) throw activity.error;
  if (anonymous.error) throw anonymous.error;

  return buildOwnerActivityReport(
    (activity.data ?? []) as BuyerActivityRow[],
    anonymous.count ?? 0
  );
}
