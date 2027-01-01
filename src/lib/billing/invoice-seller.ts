import { isValidGstin, normaliseGstin } from '@/lib/invoices/gst-certificate';

/** Who issues our invoices. Typed in by a platform admin, never guessed. */
export interface InvoiceSeller {
  legal_name: string;
  address_lines: string[];
  gstin: string;
  sac: string;
  number_prefix: string;
  issuing: boolean;
}

const MAX_LENGTH = 200;
const MAX_ADDRESS_LINES = 6;

const clean = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

export function readInvoiceSeller(
  input: unknown
): { seller: InvoiceSeller } | { error: string } {
  const body = (input && typeof input === 'object' ? input : {}) as Record<
    string,
    unknown
  >;
  const legal_name = clean(body.legal_name);
  if (!legal_name || legal_name.length > MAX_LENGTH) {
    return { error: 'Enter the name on your GST registration.' };
  }
  const address_lines = (
    Array.isArray(body.address_lines) ? body.address_lines : []
  )
    .map(clean)
    .filter(Boolean);
  if (
    !address_lines.length ||
    address_lines.length > MAX_ADDRESS_LINES ||
    address_lines.some((line) => line.length > MAX_LENGTH)
  ) {
    return { error: `Enter the address, in up to ${MAX_ADDRESS_LINES} lines.` };
  }
  const gstin = normaliseGstin(body.gstin);
  if (!isValidGstin(gstin)) return { error: 'That GSTIN is not valid.' };
  const sac = clean(body.sac);
  if (!/^\d{4,8}$/.test(sac)) {
    return { error: 'Enter the service code (SAC), 4 to 8 digits.' };
  }
  const number_prefix = clean(body.number_prefix).toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(number_prefix)) {
    return { error: 'Use 1 to 4 letters or digits to start invoice numbers.' };
  }
  return {
    seller: {
      legal_name,
      address_lines,
      gstin,
      sac,
      number_prefix,
      issuing: body.issuing === true,
    },
  };
}
