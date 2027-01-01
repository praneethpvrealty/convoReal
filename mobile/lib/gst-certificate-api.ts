import {
  gstCertificateRejection,
  type GstCertificateFile,
  type GstCertificateReadStatus,
} from '@shared/lib/invoices/gst-certificate';

import { apiFetch, ApiError, localFileSize } from './api';
import type { AgencyTaxPatch, AgencyTaxSettings } from './gst-certificate';

export interface GstCertificateUpload {
  certificate: GstCertificateFile;
  read: { status: GstCertificateReadStatus; message: string };
}

export async function fetchAgencyTaxSettings(): Promise<AgencyTaxSettings> {
  const { data } = await apiFetch<{ data: AgencyTaxSettings }>(
    '/api/invoice-settings'
  );
  return data;
}

export async function saveAgencyTaxDetails(
  patch: AgencyTaxPatch
): Promise<AgencyTaxSettings> {
  const { data } = await apiFetch<{ data: AgencyTaxSettings }>(
    '/api/invoice-settings',
    { method: 'PUT', body: JSON.stringify(patch) }
  );
  return data;
}

export async function fetchGstCertificate(): Promise<GstCertificateFile> {
  const { data } = await apiFetch<{ data: GstCertificateFile }>(
    '/api/invoice-settings/gst-certificate'
  );
  return data;
}

export async function uploadGstCertificate(file: {
  uri: string;
  name: string;
  mimeType: string;
}): Promise<GstCertificateUpload> {
  const size = await localFileSize(file.uri);
  const rejection = gstCertificateRejection(file.mimeType, size);
  if (rejection) throw new ApiError(415, rejection);
  const { File } = await import('expo-file-system');
  const bytes = await new File(file.uri).bytes();
  const form = new FormData();
  form.append('file', {
    name: file.name,
    type: file.mimeType,
    bytes: async () => bytes,
  } as unknown as Blob);
  const { data } = await apiFetch<{ data: GstCertificateUpload }>(
    '/api/invoice-settings/gst-certificate',
    { method: 'POST', body: form, timeoutMs: 60_000 }
  );
  return data;
}

export async function removeGstCertificate(): Promise<GstCertificateFile> {
  const { data } = await apiFetch<{ data: GstCertificateFile }>(
    '/api/invoice-settings/gst-certificate',
    { method: 'DELETE' }
  );
  return data;
}
