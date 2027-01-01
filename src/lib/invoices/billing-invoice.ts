export const INVOICE_HOLDS = {
  off: 'Invoices are switched off',
  amount_differs: 'The amount paid is not what the order says',
  refunded: 'Refunded before it had an invoice',
  no_details: 'The customer has no billing details',
  outside_india: 'The customer’s billing address is outside India',
} as const;

export type InvoiceHold = keyof typeof INVOICE_HOLDS;

/** The invoice list of a workspace, on web and mobile. */
export interface BillingInvoiceSummary {
  id: string;
  invoice_number: string;
  invoice_date: string;
  description: string;
  /** In the currency's smallest unit. */
  total: number;
  currency: string;
}

export interface BillingInvoice extends BillingInvoiceSummary {
  seller_name: string;
  seller_address_lines: string[];
  seller_gstin: string;
  customer_name: string;
  customer_address_lines: string[];
  customer_gstin: string | null;
  place_of_supply_code: string;
  sac: string;
  taxable_amount: number;
  gst_rate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface PaymentWithoutInvoice {
  gateway: string;
  payment_id: string;
  account_name: string;
  description: string;
  amount: number;
  currency: string;
  paid_at: string;
  /** Null when it can be issued now. */
  hold: InvoiceHold | null;
}
