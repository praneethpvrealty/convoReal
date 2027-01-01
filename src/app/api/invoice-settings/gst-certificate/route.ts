import { NextResponse } from 'next/server';

import { requireRole, toErrorResponse } from '@/lib/auth/account';
import {
  GST_CERTIFICATE_BUCKET,
  GST_CERTIFICATE_MAX_BYTES,
  GST_CERTIFICATE_READ_MESSAGES,
  GST_CERTIFICATE_SIZE_ERROR,
  GST_CERTIFICATE_TYPE_ERROR,
  hasGstCertificateDetails,
  isGstCertificateMimeType,
  type GstCertificateDetails,
  type GstCertificateFile,
  type GstCertificateReadStatus,
} from '@/lib/invoices/gst-certificate';
import { readGstCertificate } from '@/lib/invoices/gst-certificate-read';
import {
  getOrCreateInvoiceSettings,
  signedUrlFor,
} from '@/lib/invoices/server';
import type { InvoiceSettings } from '@/lib/invoices/types';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { ownObjectKey } from '@/lib/storage/url';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const maxDuration = 60;

const PREVIEW_TTL_SECONDS = 300;
const GST_CERTIFICATE_OBJECT = 'gst-certificate';

async function certificateOf(
  accountId: string,
  settings: InvoiceSettings
): Promise<GstCertificateFile> {
  const key = ownObjectKey(
    GST_CERTIFICATE_BUCKET,
    accountId,
    settings.gst_certificate_path
  );
  if (!key) {
    return {
      url: null,
      name: null,
      mime_type: null,
      uploaded_at: null,
      details: null,
    };
  }
  return {
    url: await signedUrlFor(GST_CERTIFICATE_BUCKET, key, PREVIEW_TTL_SECONDS),
    name: settings.gst_certificate_name,
    mime_type: settings.gst_certificate_mime_type,
    uploaded_at: settings.gst_certificate_uploaded_at,
    details: settings.gst_certificate_details,
  };
}

function displayName(name: string): string {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    decoded = name;
  }
  const base = decoded.split(/[\\/]/).pop() ?? '';
  const clean = Array.from(base)
    .filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
    .join('')
    .trim()
    .slice(0, 120);
  return clean || 'GST certificate';
}

export async function GET() {
  try {
    const ctx = await requireRole('admin');
    const settings = await getOrCreateInvoiceSettings(
      ctx.supabase,
      ctx.accountId
    );
    return NextResponse.json({
      data: await certificateOf(ctx.accountId, settings),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin');

    const limit = await checkRateLimit(
      `gstCertificate:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const form = await request.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }
    if (!isGstCertificateMimeType(file.type)) {
      return NextResponse.json(
        { error: GST_CERTIFICATE_TYPE_ERROR, code: 'UNSUPPORTED_TYPE' },
        { status: 415 }
      );
    }
    if (file.size > GST_CERTIFICATE_MAX_BYTES) {
      return NextResponse.json(
        { error: GST_CERTIFICATE_SIZE_ERROR, code: 'FILE_TOO_LARGE' },
        { status: 413 }
      );
    }

    await getOrCreateInvoiceSettings(ctx.supabase, ctx.accountId);
    const mimeType = file.type.toLowerCase();
    const buffer = new Uint8Array(await file.arrayBuffer());
    const objectPath = `${ctx.accountId}/${GST_CERTIFICATE_OBJECT}`;

    const { error: uploadError } = await supabaseAdmin()
      .storage.from(GST_CERTIFICATE_BUCKET)
      .upload(objectPath, Buffer.from(buffer), {
        contentType: mimeType,
        upsert: true,
        cacheControl: '0',
      });
    if (uploadError) {
      return NextResponse.json(
        { error: `Upload failed: ${uploadError.message}` },
        { status: 502 }
      );
    }

    let status: GstCertificateReadStatus = 'limit';
    let details: GstCertificateDetails | null = null;
    const readLimit = await checkRateLimit(
      `gstCertificateRead:${ctx.accountId}`,
      RATE_LIMITS.gstCertificateRead
    );
    if (readLimit.success) {
      try {
        const read = await readGstCertificate({ buffer, mimeType });
        if (!read.isCertificate) {
          status = 'not_a_certificate';
        } else if (hasGstCertificateDetails(read.details)) {
          status = 'read';
          details = read.details;
        } else {
          status = 'unreadable';
        }
      } catch (err) {
        status = 'unreadable';
        console.error(
          '[gst-certificate] read failed:',
          err instanceof Error ? err.message : err
        );
      }
    }

    const { data, error } = await ctx.supabase
      .from('invoice_settings')
      .update({
        gst_certificate_path: `${GST_CERTIFICATE_BUCKET}/${objectPath}`,
        gst_certificate_name: displayName(file.name),
        gst_certificate_mime_type: mimeType,
        gst_certificate_uploaded_at: new Date().toISOString(),
        gst_certificate_details: details,
      })
      .eq('account_id', ctx.accountId)
      .select('*')
      .single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      data: {
        certificate: await certificateOf(
          ctx.accountId,
          data as InvoiceSettings
        ),
        read: { status, message: GST_CERTIFICATE_READ_MESSAGES[status] },
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const ctx = await requireRole('admin');

    const limit = await checkRateLimit(
      `gstCertificate:${ctx.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const settings = await getOrCreateInvoiceSettings(
      ctx.supabase,
      ctx.accountId
    );

    const key = ownObjectKey(
      GST_CERTIFICATE_BUCKET,
      ctx.accountId,
      settings.gst_certificate_path
    );
    if (key) {
      const { error: removeError } = await supabaseAdmin()
        .storage.from(GST_CERTIFICATE_BUCKET)
        .remove([key]);
      if (removeError) {
        console.error('[gst-certificate] delete failed:', removeError.message);
        return NextResponse.json(
          {
            error: 'Could not delete the stored file. Try again.',
            code: 'DELETE_FAILED',
          },
          { status: 502 }
        );
      }
    }

    const { error } = await ctx.supabase
      .from('invoice_settings')
      .update({
        gst_certificate_path: null,
        gst_certificate_name: null,
        gst_certificate_mime_type: null,
        gst_certificate_uploaded_at: null,
        gst_certificate_details: null,
      })
      .eq('account_id', ctx.accountId)
      .select('id')
      .single();
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({
      data: {
        url: null,
        name: null,
        mime_type: null,
        uploaded_at: null,
        details: null,
      } satisfies GstCertificateFile,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
