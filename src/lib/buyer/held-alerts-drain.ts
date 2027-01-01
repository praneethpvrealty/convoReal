import type { SupabaseClient } from '@supabase/supabase-js';
import { sendBidOutcome } from '@/lib/den/bids';
import { sendDealModeAlert } from '@/lib/den/matching-sweep';
import type { MaskedPropertySnapshot } from '@/lib/den/masking';
import { buyerAlertHold, runClock } from '@/lib/notifications/quiet-hours';
import {
  notifyBuyersOfPropertyStatus,
  type BuyerVisiblePropertyStatus,
} from '@/lib/whatsapp/sold-notification';
import { isListingClosed } from '@/lib/inventory/listing-status';
import type { HeldAlertKind } from './held-alerts';

const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 60 * 60 * 1000;
const STALE_SEND_MS = 30 * 60 * 1000;
const EXPIRES_AFTER_MS = 24 * 60 * 60 * 1000;
const ROWS_PER_ACCOUNT = 50;
const RUN_BUDGET_MS = 120 * 1000;

interface HeldRow {
  id: string;
  account_id: string;
  contact_id: string;
  kind: HeldAlertKind;
  subject_id: string;
  variant: string;
  payload: Record<string, unknown>;
  due_at: string;
  attempt_count: number;
}

export interface HeldAlertSummary {
  sent: number;
  deferred: number;
  skipped: number;
  retrying: number;
  failed: number;
}

type Outcome =
  | { status: 'sent' }
  | { status: 'skipped'; reason: string }
  | { status: 'retry'; reason: string }
  | { status: 'failed'; reason: string };

const skipped = (reason: string): Outcome => ({ status: 'skipped', reason });
const retry = (reason: string): Outcome => ({ status: 'retry', reason });

/** Each kind is checked against what is true now, so news that was
 *  overtaken while it waited is dropped rather than sent. */
async function deliver(db: SupabaseClient, row: HeldRow): Promise<Outcome> {
  if (row.kind === 'listing_status') {
    const result = await notifyBuyersOfPropertyStatus(
      row.account_id,
      row.subject_id,
      row.variant as BuyerVisiblePropertyStatus,
      { onlyContactId: row.contact_id }
    );
    if (result.notified > 0) return { status: 'sent' };
    if (result.retryable > 0) return retry('Not delivered');
    return skipped('No longer applies, or no approved template');
  }

  if (row.kind === 'bid_outcome') {
    const { data: bid, error } = await db
      .from('property_bids')
      .select('status, counter_amount, bidder_contact_id, property_id')
      .eq('id', row.subject_id)
      .eq('bidder_account_id', row.account_id)
      .maybeSingle();
    if (error) return retry(error.message);
    if (bid?.status !== row.variant) return skipped('The offer has moved on');
    const result = await sendBidOutcome(db, {
      propertyId: bid.property_id,
      bidderAccountId: row.account_id,
      bidderContactId: row.contact_id,
      propertyTitle: String(row.payload.propertyTitle ?? 'the property'),
      outcome: row.variant as 'accepted' | 'rejected' | 'countered',
      counterAmount: bid.counter_amount,
    });
    if (result.listingHidden) return skipped('The listing is hidden');
    return result.sent || result.reachedMeta
      ? { status: 'sent' }
      : retry('Not delivered');
  }

  const [property, contact] = await Promise.all([
    db
      .from('properties')
      .select('status, deal_mode, is_published')
      .eq('id', row.subject_id)
      .maybeSingle(),
    db
      .from('contacts')
      .select('id, name, phone, status')
      .eq('id', row.contact_id)
      .eq('account_id', row.account_id)
      .maybeSingle(),
  ]);
  const lookupError = property.error ?? contact.error;
  if (lookupError) return retry(lookupError.message);
  if (
    property.data?.deal_mode !== 'aggressive' ||
    !property.data.is_published ||
    isListingClosed(property.data.status) ||
    contact.data?.status !== 'active' ||
    !contact.data.phone
  ) {
    return skipped('The listing or the contact is no longer eligible');
  }
  const result = await sendDealModeAlert(
    db,
    row.account_id,
    contact.data,
    Number(row.payload.score),
    row.payload.snapshot as MaskedPropertySnapshot
  );
  return result.sent || result.reachedMeta
    ? { status: 'sent' }
    : retry('Not delivered');
}

async function drainAccount(
  db: SupabaseClient,
  accountId: string,
  clock: () => Date,
  deadline: number,
  summary: HeldAlertSummary
): Promise<void> {
  const now = clock();
  const before = (ms: number) => new Date(now.getTime() - ms).toISOString();

  // A run that died mid-send may or may not have reached the buyer.
  // Recorded as failed, never sent again.
  const { data: stale } = await db
    .from('held_buyer_alerts')
    .update({
      status: 'failed',
      last_error: 'The run stopped mid-send; the outcome is unknown',
    })
    .eq('account_id', accountId)
    .eq('status', 'sending')
    .lt('claimed_at', before(STALE_SEND_MS))
    .select('id');
  if (stale?.length) {
    summary.failed += stale.length;
    console.error(
      `[held-alerts] ${stale.length} alerts of account ${accountId} stopped mid-send`
    );
  }

  const { data: rows, error } = await db
    .from('held_buyer_alerts')
    .select(
      'id, account_id, contact_id, kind, subject_id, variant, payload, due_at, attempt_count'
    )
    .eq('account_id', accountId)
    .eq('status', 'pending')
    .lte('due_at', now.toISOString())
    .or(`claimed_at.is.null,claimed_at.lt.${before(RETRY_AFTER_MS)}`)
    .order('due_at', { ascending: true })
    .order('created_at', { ascending: true })
    .limit(ROWS_PER_ACCOUNT);
  if (error) throw new Error(error.message);
  if (!rows?.length) return;

  const holdAt = await buyerAlertHold(accountId);
  for (const row of rows as HeldRow[]) {
    if (Date.now() > deadline) return;
    if (holdAt(clock()).isQuiet) {
      summary.deferred++;
      continue;
    }
    const attempts = row.attempt_count + 1;
    const { data: claim } = await db
      .from('held_buyer_alerts')
      .update({
        status: 'sending',
        claimed_at: clock().toISOString(),
        attempt_count: attempts,
      })
      .eq('id', row.id)
      .eq('status', 'pending')
      .eq('attempt_count', row.attempt_count)
      .select('id')
      .maybeSingle();
    if (!claim) continue;

    let outcome: Outcome;
    if (now.getTime() - new Date(row.due_at).getTime() > EXPIRES_AFTER_MS) {
      outcome = skipped('More than a day late');
    } else {
      try {
        outcome = await deliver(db, row);
      } catch (err) {
        // Thrown from an unknown point, so a retry could send it twice.
        outcome = {
          status: 'failed',
          reason: err instanceof Error ? err.message : String(err),
        };
        console.error('[held-alerts] send threw:', err);
      }
    }

    let patch: Record<string, unknown>;
    if (outcome.status === 'sent') {
      patch = { status: 'sent', last_error: null };
      summary.sent++;
    } else if (outcome.status === 'skipped') {
      patch = { status: 'skipped', last_error: outcome.reason };
      summary.skipped++;
    } else if (outcome.status === 'retry' && attempts < MAX_ATTEMPTS) {
      patch = { status: 'pending', last_error: outcome.reason };
      summary.retrying++;
    } else {
      patch = { status: 'failed', last_error: outcome.reason };
      summary.failed++;
    }
    const { error: saveError } = await db
      .from('held_buyer_alerts')
      .update(patch)
      .eq('id', row.id);
    if (saveError) {
      console.error(
        '[held-alerts] outcome not recorded:',
        row.id,
        saveError.message
      );
    }
  }
}

/** Sends the held alerts whose hours have opened, for every workspace
 *  with a connected sender. No send starts after `stopAt` (epoch ms), so a
 *  caller with a time limit is not cut off mid-send. */
export async function drainHeldBuyerAlerts(
  db: SupabaseClient,
  stopAt = Infinity
): Promise<HeldAlertSummary> {
  const summary: HeldAlertSummary = {
    sent: 0,
    deferred: 0,
    skipped: 0,
    retrying: 0,
    failed: 0,
  };
  const { data: configs, error } = await db
    .from('whatsapp_config')
    .select('account_id')
    .eq('status', 'connected');
  if (error) {
    console.error('[held-alerts] sender lookup failed:', error.message);
    return summary;
  }
  const clock = runClock(new Date());
  const deadline = Math.min(Date.now() + RUN_BUDGET_MS, stopAt);
  for (const accountId of new Set(
    (configs ?? []).map((config) => config.account_id as string)
  )) {
    if (Date.now() > deadline) break;
    try {
      await drainAccount(db, accountId, clock, deadline, summary);
    } catch (err) {
      console.error('[held-alerts] account drain failed:', accountId, err);
    }
  }
  return summary;
}
