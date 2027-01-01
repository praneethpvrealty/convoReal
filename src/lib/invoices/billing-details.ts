import { GST_STATE_CODES, normaliseStateCode, stateNameForCode } from './gst';
import { isValidGstin, normaliseGstin } from './gst-certificate';

export const BILLING_DETAILS_REQUIRED = 'BILLING_DETAILS_REQUIRED';

/** The State choice that asks for a country instead. */
export const OUTSIDE_INDIA = 'outside-india';

const INDIA = 'India';
const MAX_LENGTH = 200;
const MAX_ADDRESS_LINES = 6;

export interface BillingDetails {
  billing_name: string;
  address_lines: string[];
  country: string;
  state_code: string | null;
  gstin: string | null;
}

export interface BillingDetailsForm {
  name: string;
  address: string;
  state: string;
  country: string;
  gstin: string;
}

const clean = (value: unknown) =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

export function readBillingDetails(
  input: unknown
): { details: BillingDetails } | { error: string } {
  const body = (input && typeof input === 'object' ? input : {}) as Record<
    string,
    unknown
  >;

  const billing_name = clean(body.billing_name);
  if (!billing_name) return { error: 'Enter the billing name.' };
  if (billing_name.length > MAX_LENGTH) {
    return { error: `Keep the billing name to ${MAX_LENGTH} characters.` };
  }

  const address_lines = (
    Array.isArray(body.address_lines) ? body.address_lines : []
  )
    .map(clean)
    .filter(Boolean);
  if (!address_lines.length) return { error: 'Enter the billing address.' };
  if (
    address_lines.length > MAX_ADDRESS_LINES ||
    address_lines.some((line) => line.length > MAX_LENGTH)
  ) {
    return {
      error: `Keep the address to ${MAX_ADDRESS_LINES} lines of ${MAX_LENGTH} characters each.`,
    };
  }

  const country = clean(body.country);
  if (!country) return { error: 'Enter your country.' };
  if (country.length > MAX_LENGTH) {
    return { error: `Keep the country to ${MAX_LENGTH} characters.` };
  }

  const gstin = normaliseGstin(body.gstin);
  if (clean(body.gstin) && !isValidGstin(gstin)) {
    return { error: 'That GSTIN is not valid. Check it, or leave it empty.' };
  }

  if (country.toLowerCase() !== INDIA.toLowerCase()) {
    if (gstin) {
      return { error: 'Choose the State your GSTIN is registered in.' };
    }
    return {
      details: {
        billing_name,
        address_lines,
        country,
        state_code: null,
        gstin: null,
      },
    };
  }

  const state_code = normaliseStateCode(clean(body.state_code));
  if (!GST_STATE_CODES.some(({ code }) => code === state_code)) {
    return { error: 'Choose your State.' };
  }
  if (gstin && gstin.slice(0, 2) !== state_code) {
    const registered = stateNameForCode(gstin.slice(0, 2)) || 'another State';
    return {
      error: `That GSTIN is registered in ${registered}. Choose that State, or check the GSTIN.`,
    };
  }

  return {
    details: {
      billing_name,
      address_lines,
      country: INDIA,
      state_code,
      gstin: gstin || null,
    },
  };
}

export function billingDetailsFormFrom(
  details: BillingDetails | null | undefined
): BillingDetailsForm {
  return {
    name: details?.billing_name ?? '',
    address: (details?.address_lines ?? []).join('\n'),
    state: details ? (details.state_code ?? OUTSIDE_INDIA) : '',
    country: details && !details.state_code ? details.country : '',
    gstin: details?.gstin ?? '',
  };
}

export function readBillingDetailsForm(form: BillingDetailsForm) {
  const outside = form.state === OUTSIDE_INDIA;
  return readBillingDetails({
    billing_name: form.name,
    address_lines: form.address.split('\n'),
    country: outside ? form.country : INDIA,
    state_code: outside ? null : form.state,
    gstin: outside ? null : form.gstin,
  });
}

export function billingPlace(details: BillingDetails): string {
  return details.state_code
    ? stateNameForCode(details.state_code)
    : details.country;
}
