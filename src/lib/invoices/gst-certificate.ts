import { stateNameForCode } from './gst';

export const GST_CERTIFICATE_BUCKET = 'agency-documents';
export const GST_CERTIFICATE_MAX_BYTES = 4 * 1024 * 1024;
export const GST_CERTIFICATE_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const GST_CERTIFICATE_TYPE_ERROR =
  'Upload the certificate as a PDF or a JPEG, PNG or WebP photo.';
export const GST_CERTIFICATE_SIZE_ERROR =
  'That file is over 4 MB. Upload the first page of the certificate.';

export interface GstCertificateDetails {
  gstin?: string;
  legal_name?: string;
  trade_name?: string;
  address_lines?: string[];
  pincode?: string;
  pan?: string;
  state_code?: string;
  state_name?: string;
}

export interface GstCertificateFile {
  url: string | null;
  name: string | null;
  mime_type: string | null;
  uploaded_at: string | null;
  details: GstCertificateDetails | null;
}

export type GstCertificateReadStatus =
  'read' | 'not_a_certificate' | 'unreadable' | 'limit';

export const GST_CERTIFICATE_READ_MESSAGES: Record<
  GstCertificateReadStatus,
  string
> = {
  read: 'Certificate saved. Check the details read from it, then save them.',
  not_a_certificate:
    'The file is saved, but it does not look like a GST registration certificate, so no details were read from it.',
  unreadable:
    'The certificate is saved, but its details could not be read. Type them in yourself.',
  limit:
    'The certificate is saved. Too many certificates were read in the last hour, so type the details in yourself or upload it again later.',
};

export function isGstCertificateMimeType(
  mimeType: string | null | undefined
): boolean {
  return (GST_CERTIFICATE_MIME_TYPES as readonly string[]).includes(
    (mimeType ?? '').toLowerCase()
  );
}

export function gstCertificateRejection(
  mimeType: string | null | undefined,
  size: number | null | undefined
): string | null {
  if (!isGstCertificateMimeType(mimeType)) return GST_CERTIFICATE_TYPE_ERROR;
  if (size && size > GST_CERTIFICATE_MAX_BYTES) {
    return GST_CERTIFICATE_SIZE_ERROR;
  }
  return null;
}

const GSTIN_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function normaliseGstin(value: unknown): string {
  return typeof value === 'string'
    ? value.toUpperCase().replace(/[^0-9A-Z]/g, '')
    : '';
}

function gstinCheckCharacter(firstFourteen: string): string {
  let factor = 2;
  let sum = 0;
  for (let i = firstFourteen.length - 1; i >= 0; i--) {
    const product = factor * GSTIN_ALPHABET.indexOf(firstFourteen[i]);
    factor = factor === 2 ? 1 : 2;
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_ALPHABET[(36 - (sum % 36)) % 36];
}

export function isValidGstin(value: unknown): boolean {
  const gstin = normaliseGstin(value);
  return (
    GSTIN_SHAPE.test(gstin) &&
    gstinCheckCharacter(gstin.slice(0, 14)) === gstin[14]
  );
}

function cleanString(value: unknown, maxLength = 200): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
  return trimmed || undefined;
}

export function sanitiseGstCertificate(raw: unknown): GstCertificateDetails {
  if (!raw || typeof raw !== 'object') return {};
  const input = raw as Record<string, unknown>;
  if (input.is_gst_certificate === false) return {};
  const out: GstCertificateDetails = {};

  const gstin = normaliseGstin(input.gstin);
  if (isValidGstin(gstin)) {
    out.gstin = gstin;
    out.pan = gstin.slice(2, 12);
    const stateName = stateNameForCode(gstin.slice(0, 2));
    if (stateName) {
      out.state_code = gstin.slice(0, 2);
      out.state_name = stateName;
    }
  }

  const legalName = cleanString(input.legal_name);
  if (legalName) out.legal_name = legalName;

  const tradeName = cleanString(input.trade_name);
  if (tradeName && tradeName.toLowerCase() !== legalName?.toLowerCase()) {
    out.trade_name = tradeName;
  }

  if (Array.isArray(input.address_lines)) {
    const lines = input.address_lines
      .map((line) => cleanString(line))
      .filter((line): line is string => Boolean(line))
      .slice(0, 6);
    if (lines.length) out.address_lines = lines;
  }

  const pincode = cleanString(input.pincode, 12)?.replace(/\D/g, '');
  if (pincode && /^[1-9]\d{5}$/.test(pincode)) out.pincode = pincode;

  return out;
}

export function hasGstCertificateDetails(
  details: GstCertificateDetails | null | undefined
): details is GstCertificateDetails {
  return Boolean(
    details &&
    (details.gstin || details.legal_name || details.address_lines?.length)
  );
}

export function gstCertificateDetailRows(
  details: GstCertificateDetails
): { label: string; value: string }[] {
  return [
    { label: 'Legal name', value: details.legal_name },
    { label: 'Trade name', value: details.trade_name },
    {
      label: 'Address',
      value: [...(details.address_lines ?? []), details.pincode]
        .filter(Boolean)
        .join(', '),
    },
    { label: 'GSTIN', value: details.gstin },
    { label: 'PAN', value: details.pan },
    { label: 'State', value: details.state_name },
  ].filter((row): row is { label: string; value: string } =>
    Boolean(row.value)
  );
}

export interface GstCertificateLetterhead {
  legal_name?: string;
  address_lines?: string[];
  gstin?: string;
  pan?: string;
  state_code?: string;
}

export function letterheadFromCertificate(
  details: GstCertificateDetails | null | undefined
): GstCertificateLetterhead {
  if (!details) return {};
  const out: GstCertificateLetterhead = {};
  if (details.legal_name) out.legal_name = details.legal_name;
  if (details.address_lines?.length) {
    const lines = [...details.address_lines];
    if (
      details.pincode &&
      !lines.some((line) => line.includes(details.pincode!))
    ) {
      lines[lines.length - 1] =
        `${lines[lines.length - 1]} - ${details.pincode}`;
    }
    out.address_lines = lines;
  }
  if (details.gstin) out.gstin = details.gstin;
  if (details.pan) out.pan = details.pan;
  if (details.state_code) out.state_code = details.state_code;
  return out;
}
