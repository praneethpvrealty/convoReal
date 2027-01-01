import type { AccountContext } from '@/lib/auth/account';
import { defaultStageForConversion } from '@/lib/deals/conversion';
import { resolveDefaultPipeline } from '@/lib/deals/default-pipeline';
import type { DealEventSource } from '@/lib/deals/events';
import { focusNewDealJourney } from '@/lib/deals/new-deal-focus';
import { standardMilestoneRows } from '@/lib/deals/milestones';
import { participantsToStore } from '@/lib/deals/participants';
import { syncDealParticipants } from '@/lib/deals/participants-server';
import { actorName } from '@/lib/deals/server';
import { brokerageColumns } from '@/lib/deals/stage-move';
import {
  insertInvoiceDraft,
  loadInvoiceDeal,
  prepareInvoice,
  type InvoiceDraftDeal,
  type InvoiceDraftTerms,
  type PreparedInvoice,
} from '@/lib/invoices/create-draft';
import {
  INVOICE_DISCOUNT_TOO_BIG,
  invoiceDiscount,
  invoiceGross,
  printedBasis,
} from '@/lib/invoices/line-items';
import { contactDisplayName, recalculate } from '@/lib/invoices/prefill';
import type { Invoice, InvoiceBasis } from '@/lib/invoices/types';
import { setListingStatusFromDeal } from '@/lib/inventory/listing-status-sync';
import { splitUnitNumber } from '@/lib/inventory/unit-number';
import { SPEC_DEFAULT_STAGES } from '@/lib/pipelines/default-stages';
import {
  dealStatusForStage,
  propertyStatusForPipelineStage,
} from '@/lib/pipelines/stage-semantics';
import { entityHref } from '../entities';
import {
  dealInvoiceHref,
  LIVE_INVOICE_GSTIN,
  LIVE_INVOICE_RATE,
  LIVE_INVOICE_VALUE,
  LIVE_INVOICE_WHO,
  type LiveInvoicePlan,
} from './invoice';
import type { LiveInvoice } from './protocol';

type InvoiceContext = Pick<
  AccountContext,
  'supabase' | 'accountId' | 'userId' | 'profileId'
>;

interface Refusal {
  error: string;
  status: number;
}

interface ListingRow {
  id: string;
  title: string | null;
  unit_no: string | null;
  property_code: string | null;
  price: number | null;
  owner_contact_id: string | null;
  status: string | null;
}

interface Worked {
  invoice: LiveInvoice;
  customer: string;
  listing: ListingRow | null;
  deal: InvoiceDraftDeal;
  /** The deal as saved, before the figures agreed for this invoice. */
  saved: InvoiceDraftDeal | null;
  prepared: PreparedInvoice;
  asking: boolean;
  /** A listing offered in place of the property named, which has another
   *  number. Linking it would mark the wrong listing as sold. */
  standIn: string | null;
}

function indiaToday(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    now
  );
}

function newDealTitle(
  customer: string,
  words: string | undefined,
  listing: ListingRow | null
): string {
  const what =
    words ||
    (listing?.unit_no?.trim()
      ? `Property No. ${listing.unit_no.trim()}`
      : listing?.title?.trim()) ||
    'Property';
  return `${customer} — ${what}`.slice(0, 200);
}

async function findDeal(
  ctx: InvoiceContext,
  asked: LiveInvoice,
  title: string
): Promise<InvoiceDraftDeal | Refusal | null> {
  if (asked.dealId) return loadInvoiceDeal(ctx, asked.dealId);
  let query = ctx.supabase
    .from('deals')
    .select('id')
    .eq('account_id', ctx.accountId)
    .eq('contact_id', asked.contactId)
    .neq('status', 'lost');
  query = asked.propertyId
    ? query.eq('property_id', asked.propertyId)
    : query.is('property_id', null).eq('title', title);
  const { data, error } = await query
    .order('updated_at', { ascending: false })
    .limit(1);
  if (error) return { error: error.message, status: 400 };
  const found = data?.[0]?.id as string | undefined;
  return found ? loadInvoiceDeal(ctx, found) : null;
}

async function workOut(
  ctx: InvoiceContext,
  asked: LiveInvoice,
  now: Date
): Promise<Worked | Refusal> {
  const { data: contact, error: contactError } = await ctx.supabase
    .from('contacts')
    .select('id, salutation, name, second_name, phone')
    .eq('id', asked.contactId)
    .eq('account_id', ctx.accountId)
    .maybeSingle();
  if (contactError) return { error: contactError.message, status: 400 };
  if (!contact) return { error: LIVE_INVOICE_WHO, status: 404 };
  const customer =
    contactDisplayName(contact) || (contact.phone as string) || 'Customer';

  const early = asked.dealId ? await findDeal(ctx, asked, '') : null;
  if (early && 'error' in early) return early;
  const propertyId = asked.propertyId ?? early?.property_id ?? undefined;
  let listing: ListingRow | null = null;
  if (propertyId) {
    const { data, error } = await ctx.supabase
      .from('properties')
      .select(
        'id, title, unit_no, property_code, price, owner_contact_id, status'
      )
      .eq('id', propertyId)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (error) return { error: error.message, status: 400 };
    if (!data) {
      return { error: 'That listing is no longer available.', status: 404 };
    }
    listing = data as ListingRow;
  }
  let standIn: string | null = null;
  if (listing && !asked.dealId && isAnotherUnit(asked.property, listing)) {
    standIn = listing.title || listing.property_code || 'That listing';
    listing = null;
  }
  const linked = { ...asked, propertyId: listing?.id };

  const title = newDealTitle(customer, asked.property, listing);
  const saved = early ?? (await findDeal(ctx, linked, title));
  if (saved && 'error' in saved) return saved;

  const dealValue = Number(saved?.value) || 0;
  const askingPrice = Number(listing?.price) || 0;
  const value = asked.value ?? (dealValue || askingPrice);
  const dealRate = Number(saved?.brokerage_value) || 0;
  if (!asked.amount && !asked.percent && !dealRate) {
    return { error: LIVE_INVOICE_RATE, status: 400 };
  }
  const type = asked.amount
    ? 'fixed'
    : asked.percent
      ? 'percentage'
      : (saved?.brokerage_type ?? 'percentage');
  if (type === 'percentage' && !value) {
    return { error: LIVE_INVOICE_VALUE, status: 400 };
  }
  const agreed: InvoiceBasis = {
    type,
    deal_value: value,
    brokerage: asked.amount ?? asked.percent ?? dealRate,
    stated: true,
  };
  const stated =
    asked.amount != null || asked.percent != null || asked.value != null;
  const side =
    asked.side ??
    (listing?.owner_contact_id === asked.contactId ? 'seller' : undefined);

  const deal: InvoiceDraftDeal = {
    id: saved?.id ?? null,
    title: saved?.title ?? title,
    value,
    currency: saved?.currency ?? 'INR',
    brokerage_type: agreed.type,
    brokerage_value: agreed.brokerage,
    contact_id: asked.contactId,
    property_id: listing?.id ?? null,
  };
  const terms: InvoiceDraftTerms = {
    side,
    invoiceDate: indiaToday(now),
    ...(stated
      ? { basis: agreed, sharePercent: 100 }
      : { sharePercent: asked.share }),
    subject: asked.property,
    discount: asked.discount,
    gst: asked.gst,
  };
  const prepared = await prepareInvoice(ctx, deal, terms);
  if (
    asked.discount &&
    asked.discount >= invoiceGross(prepared.prefill.line_items)
  ) {
    return { error: INVOICE_DISCOUNT_TOO_BIG, status: 400 };
  }
  return {
    invoice: {
      ...asked,
      propertyId: listing?.id,
      ...(saved?.id ? { dealId: saved.id } : {}),
      ...(stated && value ? { value } : {}),
      ...(stated ? {} : { share: prepared.prefill.share_percent }),
      side: prepared.prefill.side === 'seller' ? 'seller' : 'buyer',
    },
    customer,
    listing,
    deal,
    saved,
    prepared,
    asking: !asked.value && !dealValue && type === 'percentage',
    standIn,
  };
}

export async function planLiveInvoice(
  ctx: InvoiceContext,
  asked: LiveInvoice,
  now: Date = new Date()
): Promise<LiveInvoicePlan | Refusal> {
  const worked = await workOut(ctx, asked, now);
  if ('error' in worked) return worked;
  const { prefill } = worked.prepared;
  const basis = printedBasis(prefill.line_items[0], prefill.share_percent);
  const { saved, listing } = worked;
  const marksListing =
    !saved && marksUnderContract(listing, await expectedStage(ctx));
  const differs =
    !!saved &&
    ((Number(saved.value) > 0 &&
      Number(saved.value) !== Number(worked.deal.value)) ||
      (Number(saved.brokerage_value) > 0 &&
        (Number(saved.brokerage_value) !== worked.deal.brokerage_value ||
          (saved.brokerage_type ?? 'percentage') !==
            worked.deal.brokerage_type)));
  return {
    invoice: worked.invoice,
    customer: {
      label: worked.customer,
      navigateTo: entityHref('contact', asked.contactId),
      ref: { entity: 'contacts', id: asked.contactId },
    },
    listing: listing
      ? {
          label: listing.title || listing.property_code || 'Listing',
          ...(listing.property_code ? { subtitle: listing.property_code } : {}),
          navigateTo: entityHref('property', listing.id),
          ref: { entity: 'properties', id: listing.id },
        }
      : null,
    deal: saved?.id
      ? {
          label: saved.title || 'Deal',
          navigateTo: `/pipelines?dealId=${saved.id}`,
          ref: { entity: 'deals', id: saved.id },
        }
      : null,
    brokerage: invoiceGross(prefill.line_items),
    basis: basis ? { value: basis.deal_value, percent: basis.brokerage } : null,
    sharePercent: prefill.share_percent,
    discount: invoiceDiscount(prefill.line_items),
    taxable: prefill.taxable_total,
    cgst: prefill.cgst,
    sgst: prefill.sgst,
    igst: prefill.igst,
    gstRate: prefill.gst_rate,
    total: prefill.grand_total,
    notes: [
      ...(worked.asking
        ? [
            'Worked out on the listing’s asking price. Say the sale value if it was different.',
          ]
        : []),
      ...(marksListing
        ? ['Creating the deal also marks this listing Under Contract.']
        : []),
      ...(worked.standIn
        ? [
            `${worked.standIn} is a different property, so it is not linked to this deal.`,
          ]
        : []),
      ...(listing
        ? []
        : [
            'This property is not linked to a listing. The invoice prints it in your words.',
          ]),
      ...(differs
        ? [
            'The deal has different figures. They stay as they are, and only this invoice uses yours.',
          ]
        : []),
      ...(prefill.issuer.legal_name
        ? []
        : [
            'Add your firm name and address in invoice settings before you issue it.',
          ]),
      ...(prefill.gst_mode !== 'nil' && !prefill.issuer.gstin?.trim()
        ? [LIVE_INVOICE_GSTIN]
        : []),
    ],
  };
}

type StageRow = Parameters<typeof defaultStageForConversion>[0][number];

function isAnotherUnit(
  words: string | undefined,
  listing: ListingRow
): boolean {
  const named = splitUnitNumber(words)?.unit;
  if (!named) return false;
  const saved =
    listing.unit_no?.toLowerCase() ||
    splitUnitNumber(listing.title ?? undefined)?.unit;
  return (
    !!saved && !new RegExp(`(^|[^0-9a-z])${named}([^0-9a-z]|$)`).test(saved)
  );
}

function marksUnderContract(
  listing: ListingRow | null,
  stage: StageRow | null
): boolean {
  return (
    listing?.status === 'Available' &&
    !!stage &&
    propertyStatusForPipelineStage(stage) === 'Under Contract'
  );
}

async function closingStage(
  ctx: InvoiceContext,
  pipelineId: string
): Promise<StageRow | null> {
  const { data: stages } = await ctx.supabase
    .from('pipeline_stages')
    .select('id, name, position, stage_type')
    .eq('pipeline_id', pipelineId)
    .order('position');
  return defaultStageForConversion(stages ?? [], 'closing');
}

/** The stage a new deal would open on, without creating a pipeline. */
async function expectedStage(ctx: InvoiceContext): Promise<StageRow | null> {
  const { data } = await ctx.supabase
    .from('pipelines')
    .select('id')
    .eq('account_id', ctx.accountId)
    .order('created_at')
    .limit(1);
  const pipelineId = data?.[0]?.id as string | undefined;
  return pipelineId
    ? closingStage(ctx, pipelineId)
    : defaultStageForConversion(
        SPEC_DEFAULT_STAGES.map((stage) => ({ ...stage, id: stage.name })),
        'closing'
      );
}

async function openDeal(
  ctx: InvoiceContext,
  worked: Worked,
  source: DealEventSource
): Promise<string | Refusal> {
  const pipeline = await resolveDefaultPipeline(ctx);
  if ('error' in pipeline) return { error: pipeline.error, status: 500 };
  const stage = await closingStage(ctx, pipeline.id);
  if (!stage) {
    return {
      error: 'Your pipeline has no active stage to open a deal on.',
      status: 409,
    };
  }
  const { deal } = worked;
  const { data: created, error } = await ctx.supabase
    .from('deals')
    .insert({
      user_id: ctx.userId,
      account_id: ctx.accountId,
      title: deal.title,
      value: deal.value ?? 0,
      currency: deal.currency,
      contact_id: deal.contact_id,
      property_id: deal.property_id,
      pipeline_id: pipeline.id,
      stage_id: stage.id,
      status: dealStatusForStage(stage),
      ...agreedBrokerage(deal),
    })
    .select('id')
    .single();
  if (error || !created) {
    return {
      error: error?.message ?? 'Could not create the deal',
      status: 500,
    };
  }
  const dealId = created.id as string;
  const { error: milestonesError } = await ctx.supabase
    .from('deal_milestones')
    .insert(standardMilestoneRows(ctx.accountId, dealId));
  if (milestonesError) {
    console.warn('[live-invoice] milestones not added:', milestonesError);
  }
  if (deal.property_id && marksUnderContract(worked.listing, stage)) {
    await setListingStatusFromDeal(
      ctx.supabase,
      ctx.accountId,
      deal.property_id,
      'Under Contract'
    );
  }
  try {
    await focusNewDealJourney(ctx.supabase, {
      accountId: ctx.accountId,
      userId: ctx.userId,
      deal,
    });
    const people = participantsToStore([
      {
        contact_id: worked.invoice.contactId,
        role: worked.invoice.side === 'seller' ? 'seller' : 'buyer',
      },
    ]);
    if (people.length) {
      await syncDealParticipants({
        db: ctx.supabase,
        accountId: ctx.accountId,
        dealId,
        userId: ctx.userId,
        actorName: await actorName(ctx.supabase, ctx.accountId, ctx.userId),
        source,
        participants: people,
      });
    }
  } catch (err) {
    console.warn('[live-invoice] new deal not fully linked:', err);
  }
  return dealId;
}

function agreedBrokerage(deal: InvoiceDraftDeal) {
  return brokerageColumns(deal.value, {
    brokerage_type: deal.brokerage_type ?? 'percentage',
    brokerage_value: Number(deal.brokerage_value) || 0,
  });
}

/** Figures the member stated fill a deal that has none; they never replace
 *  what is already on it. */
async function fillEmptyDeal(
  ctx: InvoiceContext,
  { deal, saved }: Worked
): Promise<void> {
  if (
    !saved?.id ||
    Number(saved.value) > 0 ||
    Number(saved.brokerage_value) > 0
  )
    return;
  const { data, error } = await ctx.supabase
    .from('deals')
    .update({ value: deal.value ?? 0, ...agreedBrokerage(deal) })
    .eq('id', saved.id)
    .eq('account_id', ctx.accountId)
    .select('id');
  if (error || !data?.length)
    console.warn('[live-invoice] deal figures not saved:', error);
}

type GstDraft = Pick<
  Invoice,
  | 'id'
  | 'status'
  | 'line_items'
  | 'gst_mode'
  | 'gst_rate'
  | 'issuer'
  | 'place_of_supply_code'
>;

/** GST asked for after the draft was made changes that draft, and nothing
 *  else on it. An issued invoice is left as it is. */
async function applyAskedGst(
  ctx: InvoiceContext,
  draft: GstDraft,
  gst: number | undefined
): Promise<Refusal | null> {
  if (gst == null || draft.status !== 'draft') return null;
  const charged = draft.gst_mode !== 'nil';
  if (gst > 0 ? charged && Number(draft.gst_rate) === gst : !charged) {
    return null;
  }
  const gst_rate = gst > 0 ? gst : draft.gst_rate;
  const { data, error } = await ctx.supabase
    .from('invoices')
    .update({
      gst_rate,
      ...recalculate({
        line_items: draft.line_items ?? [],
        gst_mode: gst > 0 ? (charged ? draft.gst_mode : 'intra') : 'nil',
        gst_rate,
        issuer: draft.issuer,
        place_of_supply_code: draft.place_of_supply_code,
      }),
    })
    .eq('id', draft.id)
    .eq('account_id', ctx.accountId)
    .eq('status', 'draft')
    .select('id');
  return error || !data?.length
    ? {
        error: error?.message ?? 'The GST on this draft could not be changed.',
        status: 400,
      }
    : null;
}

export async function createLiveInvoice(
  ctx: InvoiceContext,
  asked: LiveInvoice,
  source: DealEventSource,
  request: Request,
  now: Date = new Date()
): Promise<{ navigateTo: string; existing: boolean } | Refusal> {
  const worked = await workOut(ctx, asked, now);
  if ('error' in worked) return worked;
  const { prefill } = worked.prepared;

  if (worked.saved?.id) {
    const { data: same, error } = await ctx.supabase
      .from('invoices')
      .select(
        'id, status, line_items, gst_mode, gst_rate, issuer, place_of_supply_code'
      )
      .eq('account_id', ctx.accountId)
      .eq('deal_id', worked.saved.id)
      .eq('contact_id', asked.contactId)
      .eq('side', prefill.side)
      .eq('taxable_total', prefill.taxable_total)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(1);
    if (error) return { error: error.message, status: 400 };
    const already = same?.[0] as GstDraft | undefined;
    if (already) {
      const refused = await applyAskedGst(ctx, already, asked.gst);
      if (refused) return refused;
      return {
        navigateTo: dealInvoiceHref(
          worked.saved.id,
          already.id,
          already.status === 'draft'
        ),
        existing: true,
      };
    }
    await fillEmptyDeal(ctx, worked);
  }

  const dealId = worked.saved?.id ?? (await openDeal(ctx, worked, source));
  if (typeof dealId !== 'string') return dealId;
  const created = await insertInvoiceDraft(
    ctx,
    { ...worked.deal, id: dealId },
    worked.prepared,
    request
  );
  if ('error' in created) return created;
  return {
    navigateTo: dealInvoiceHref(dealId, created.invoice.id, true),
    existing: false,
  };
}
