'use client';

import { Fragment, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileCheck2, Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  GST_CERTIFICATE_MIME_TYPES,
  gstCertificateDetailRows,
  gstCertificateRejection,
  hasGstCertificateDetails,
  letterheadFromCertificate,
  type GstCertificateFile,
  type GstCertificateLetterhead,
  type GstCertificateReadStatus,
} from '@/lib/invoices/gst-certificate';

interface GstCertificateFieldProps {
  onUse: (letterhead: GstCertificateLetterhead) => void;
}

const QUERY_KEY = ['gst-certificate'];

export function GstCertificateField({ onUse }: GstCertificateFieldProps) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const { data: certificate, refetch } = useQuery({
    queryKey: QUERY_KEY,
    retry: false,
    queryFn: async (): Promise<GstCertificateFile> => {
      const response = await fetch('/api/invoice-settings/gst-certificate');
      const json = await response.json();
      if (!response.ok) throw new Error(json?.error || 'Could not load');
      return json.data;
    },
  });

  async function upload(file: File) {
    const rejection = gstCertificateRejection(file.type, file.size);
    if (rejection) {
      toast.error(rejection);
      return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch('/api/invoice-settings/gst-certificate', {
        method: 'POST',
        body,
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.error || 'Upload failed');
      const result = json.data as {
        certificate: GstCertificateFile;
        read: { status: GstCertificateReadStatus; message: string };
      };
      queryClient.setQueryData(QUERY_KEY, result.certificate);
      if (result.read.status === 'read') toast.success(result.read.message);
      else toast.warning(result.read.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function view() {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    const fresh = await refetch();
    const url = fresh.isError ? null : fresh.data?.url;
    if (!url) {
      tab?.close();
      toast.error('Could not open the certificate. Try again.');
      return;
    }
    if (tab) tab.location.href = url;
    else window.location.assign(url);
  }

  async function remove() {
    setBusy(true);
    try {
      const response = await fetch('/api/invoice-settings/gst-certificate', {
        method: 'DELETE',
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json?.error || 'Could not remove');
      queryClient.setQueryData(QUERY_KEY, json.data);
      toast.success('GST certificate removed. Your invoice details are kept.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not remove');
    } finally {
      setBusy(false);
    }
  }

  if (!certificate) return null;

  const details = hasGstCertificateDetails(certificate.details)
    ? certificate.details
    : null;

  return (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <FileCheck2 className="text-primary h-4 w-4" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white">GST certificate</p>
          {certificate.url ? (
            <button
              type="button"
              onClick={() => void view()}
              className="text-primary block max-w-full truncate text-left text-xs hover:underline"
            >
              {certificate.name || 'View certificate'}
            </button>
          ) : (
            <p className="text-xs text-slate-500">
              Upload it as a PDF or photo, up to 4 MB. ConvoReal keeps it with
              your agency details and reads the firm name, address and GSTIN for
              you to check.
            </p>
          )}
        </div>
        <input
          ref={input}
          type="file"
          className="hidden"
          aria-label="GST certificate file"
          accept={GST_CERTIFICATE_MIME_TYPES.join(',')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}
          {certificate.url ? 'Replace' : 'Upload'}
        </Button>
        {certificate.url && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="Remove GST certificate"
            onClick={remove}
            disabled={busy}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
      </div>

      {details && (
        <div className="space-y-2 border-t border-slate-800 pt-3">
          <p className="text-xs font-semibold text-slate-300">
            Read from the certificate
          </p>
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[8rem_1fr]">
            {gstCertificateDetailRows(details).map((row) => (
              <Fragment key={row.label}>
                <dt className="text-slate-500">{row.label}</dt>
                <dd className="text-slate-200">{row.value}</dd>
              </Fragment>
            ))}
          </dl>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                onUse(letterheadFromCertificate(details));
                toast.success(
                  'Filled in from the certificate. Check the details, then save invoice settings.'
                );
              }}
            >
              Use these details
            </Button>
            <p className="text-[11px] text-slate-500">
              Nothing changes on your invoices until you save.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
