import { formatInrPlain } from '../../format/currency';
import type { LiveInvoice, LiveResult, LiveResultItem } from './protocol';

export const LIVE_INVOICE_PATH = '/api/copilot/live/invoice';
export const LIVE_INVOICE_CREATE = 'Create draft invoice';
export const LIVE_INVOICE_CREATING = 'Creating the draft';
export const LIVE_INVOICE_FAILED =
  'The draft could not be created. Please try again.';
export const LIVE_INVOICE_NOTE =
  'Nothing is created yet. Create draft invoice opens it for you to check. It is issued and sent only when you do that yourself.';
export const LIVE_INVOICE_WHO =
  'Who is this invoice for? Say their name as it is saved in your contacts.';
export const LIVE_INVOICE_RATE =
  'What brokerage should I bill? Say a percentage or an amount.';
export const LIVE_INVOICE_VALUE =
  'What is the property’s sale value? The brokerage is worked out on it.';
export const LIVE_INVOICE_READ_ONLY =
  'Your access is view only, so you cannot prepare an invoice.';
const MAX_PROPERTY_WORDS = 160;

const UNITS: Array<[RegExp, number]> = [
  [/^(?:cr|crs|crore|crores)$/, 10_000_000],
  [/^(?:l|lac|lacs|lakh|lakhs)$/, 100_000],
  [/^(?:k|thousand)$/, 1_000],
];

export function readRupees(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const parts = [
    ...value.toLowerCase().matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([a-z]+)?/g),
  ];
  if (!parts.length) return null;
  let total = 0;
  for (const [, digits, word] of parts) {
    const scale = word
      ? (UNITS.find(([unit]) => unit.test(word))?.[1] ?? 1)
      : 1;
    total += Number(digits.replace(/,/g, '')) * scale;
  }
  const rounded = Math.round(total * 100) / 100;
  return Number.isFinite(rounded) && rounded > 0 ? rounded : null;
}

export function readPercent(value: unknown): number | null {
  const parsed =
    typeof value === 'string' ? Number(value.replace(/[%\s]/g, '')) : value;
  return typeof parsed === 'number' && parsed > 0 && parsed <= 100
    ? parsed
    : null;
}

const PREPARES_INVOICE =
  /\b(?:(?:raise|create|make|prepare|generate|issue)\b(?:\s+[\w'’-]+){0,4}?|(?:need|want|draft)\s+(?:an?|the|one|his|her|their|my)\b(?:\s+[\w'’-]+){0,2}?)\s+invoices?\b|^\s*(?:an?\s+)?(?:brokerage\s+)?invoice\s+(?:for|to)\b/i;
const ASKS_ABOUT =
  /\b(?:how|where|when|why|whether|which|know|explain|list|show|find)\b[^.?!]*\binvoices?\b|^\s*(?:what|who|is|are|does|did|do|can\s+i|have)\b/i;

export function isLiveInvoice(message: string): boolean {
  return PREPARES_INVOICE.test(message) && !ASKS_ABOUT.test(message);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value: unknown): string | undefined {
  return typeof value === 'string' && UUID.test(value) ? value : undefined;
}

export function readLiveInvoice(raw: unknown): LiveInvoice | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;
  const contactId = id(input.contactId);
  if (!contactId) return null;
  const propertyId = id(input.propertyId);
  const dealId = id(input.dealId);
  const property =
    typeof input.property === 'string'
      ? input.property.replace(/\s+/g, ' ').trim().slice(0, MAX_PROPERTY_WORDS)
      : '';
  const value = readRupees(input.value);
  const amount = readRupees(input.amount);
  const percent = readPercent(input.percent);
  const discount = readRupees(input.discount);
  const share = readPercent(input.share);
  return {
    contactId,
    ...(propertyId ? { propertyId } : {}),
    ...(dealId ? { dealId } : {}),
    ...(property ? { property } : {}),
    ...(value ? { value } : {}),
    ...(amount ? { amount } : percent ? { percent } : {}),
    ...(input.side === 'buyer' || input.side === 'seller'
      ? { side: input.side }
      : {}),
    ...(discount ? { discount } : {}),
    ...(share ? { share } : {}),
  };
}

/** What the draft would hold, worked out by the same code that makes it. */
export interface LiveInvoicePlan {
  invoice: LiveInvoice;
  customer: LiveResultItem;
  listing: LiveResultItem | null;
  deal: LiveResultItem | null;
  brokerage: number;
  basis: { value: number; percent: number } | null;
  sharePercent: number;
  discount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  gstRate: number;
  total: number;
  notes: string[];
}

export function liveInvoiceAsk(title: string): LiveResult {
  return { title, groups: [], notes: [] };
}

function trimmed(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

export function buildInvoiceResult(plan: LiveInvoicePlan): LiveResult {
  const money = (value: number) =>
    formatInrPlain(value, Number.isInteger(value) ? 0 : 2);
  const gst = plan.cgst + plan.sgst + plan.igst;
  const amounts: LiveResultItem[] = [
    {
      label: `Brokerage ${money(plan.brokerage)}`,
      ...(plan.basis
        ? {
            subtitle: `${trimmed(plan.basis.percent)}% of ${money(plan.basis.value)}${
              plan.sharePercent < 100
                ? `, ${trimmed(plan.sharePercent)}% share`
                : ''
            }`,
          }
        : {}),
    },
    ...(plan.discount ? [{ label: `Discount ${money(plan.discount)}` }] : []),
    gst > 0
      ? {
          label: `GST ${money(gst)}`,
          subtitle: plan.igst
            ? `IGST at ${trimmed(plan.gstRate)}%`
            : `CGST and SGST at ${trimmed(plan.gstRate / 2)}% each`,
        }
      : { label: 'No GST', subtitle: 'As set in your invoice settings' },
    { label: `Total ${money(plan.total)}` },
  ];
  return {
    title: `Invoice draft for ${plan.customer.label}`,
    summary: `The invoice for ${plan.customer.label} comes to ${money(plan.total)}${
      gst > 0 ? ' with GST' : ''
    }. Check it and press ${LIVE_INVOICE_CREATE}.`,
    groups: [
      { heading: 'Customer', items: [plan.customer] },
      {
        heading: 'Property',
        items: [
          ...(plan.invoice.property
            ? [{ label: plan.invoice.property, subtitle: 'Printed like this' }]
            : []),
          ...(plan.listing ? [plan.listing] : []),
        ],
      },
      {
        heading: 'Deal',
        items: [plan.deal ?? { label: 'A new deal on your pipeline' }],
      },
      { heading: 'Amount', items: amounts },
    ].filter(({ items }) => items.length),
    notes: [...plan.notes, LIVE_INVOICE_NOTE],
    invoice: plan.invoice,
  };
}

export function dealInvoiceHref(
  dealId: string,
  invoiceId: string,
  editable: boolean
): string {
  return `/deals/${dealId}?tab=invoices${editable ? `&invoice=${invoiceId}` : ''}`;
}

/** The screen to open once the draft exists, or what went wrong. */
export function readLiveInvoiceReply(
  ok: boolean,
  body: unknown
): { navigateTo: string } | { error: string } {
  const reply = (body ?? {}) as {
    data?: { navigateTo?: unknown };
    error?: unknown;
  };
  if (ok && typeof reply.data?.navigateTo === 'string') {
    return { navigateTo: reply.data.navigateTo };
  }
  return {
    error: typeof reply.error === 'string' ? reply.error : LIVE_INVOICE_FAILED,
  };
}
