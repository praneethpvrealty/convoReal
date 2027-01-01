import { stateNameForCode } from '@shared/lib/invoices/gst';
import {
  isValidGstin,
  letterheadFromCertificate,
  normaliseGstin,
  type GstCertificateDetails,
} from '@shared/lib/invoices/gst-certificate';

export interface AgencyTaxSettings {
  legal_name: string | null;
  address_lines: string[] | null;
  gstin: string | null;
  pan: string | null;
  state_name: string | null;
}

export interface AgencyTaxForm {
  legalName: string;
  address: string;
  gstin: string;
  pan: string;
}

export interface AgencyTaxPatch {
  legal_name: string;
  address_lines: string[];
  gstin: string;
  pan: string;
  state_code?: string;
}

export function agencyTaxFormFrom(
  settings: AgencyTaxSettings | null | undefined
): AgencyTaxForm {
  return {
    legalName: settings?.legal_name ?? '',
    address: (settings?.address_lines ?? []).join('\n'),
    gstin: settings?.gstin ?? '',
    pan: settings?.pan ?? '',
  };
}

export function fillAgencyTaxForm(
  form: AgencyTaxForm,
  details: GstCertificateDetails | null | undefined
): AgencyTaxForm {
  const letterhead = letterheadFromCertificate(details);
  return {
    legalName: letterhead.legal_name ?? form.legalName,
    address: letterhead.address_lines?.join('\n') ?? form.address,
    gstin: letterhead.gstin ?? form.gstin,
    pan: letterhead.pan ?? form.pan,
  };
}

export function gstinStateName(gstin: string): string | null {
  const normalised = normaliseGstin(gstin);
  if (!isValidGstin(normalised)) return null;
  return stateNameForCode(normalised.slice(0, 2)) || null;
}

export function agencyTaxPatch(form: AgencyTaxForm): AgencyTaxPatch {
  const gstin = normaliseGstin(form.gstin);
  return {
    legal_name: form.legalName.trim(),
    address_lines: form.address
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    gstin,
    pan: form.pan.trim().toUpperCase(),
    ...(gstinStateName(gstin) ? { state_code: gstin.slice(0, 2) } : {}),
  };
}

export function isAgencyTaxFormChanged(
  form: AgencyTaxForm,
  settings: AgencyTaxSettings | null | undefined
): boolean {
  const saved = agencyTaxFormFrom(settings);
  return (
    form.legalName.trim() !== saved.legalName.trim() ||
    form.address.trim() !== saved.address.trim() ||
    normaliseGstin(form.gstin) !== normaliseGstin(saved.gstin) ||
    form.pan.trim().toUpperCase() !== saved.pan.trim().toUpperCase()
  );
}
