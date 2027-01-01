import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GST_CERTIFICATE_BUCKET,
  GST_CERTIFICATE_READ_MESSAGES,
} from '@/lib/invoices/gst-certificate';
import { ACCOUNT_BUCKETS } from '@/lib/storage/stored-file-deletion';
import { foreignStoragePaths } from '@/test/foreign-storage-paths';

const readGstCertificate = vi.hoisted(() => vi.fn());
const checkRateLimit = vi.hoisted(() => vi.fn());

let settings: Record<string, unknown>;
let updates: Record<string, unknown>[];
let uploads: { key: string; contentType: string; upsert: boolean }[];
let signed: [string, number][];
let removed: string[][];
let roles: string[];
let removeError: { message: string } | null;

vi.mock('@/lib/auth/account', () => ({
  requireRole: async (role: string) => {
    roles.push(role);
    const query = {
      select: () => query,
      eq: () => query,
      update: (row: Record<string, unknown>) => {
        updates.push(row);
        settings = { ...settings, ...row };
        return query;
      },
      maybeSingle: async () => ({ data: settings, error: null }),
      single: async () => ({ data: settings, error: null }),
    };
    return {
      accountId: 'acc-1',
      userId: 'user-1',
      supabase: { from: () => query },
    };
  },
  toErrorResponse: (error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
}));

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        upload: async (
          key: string,
          _body: unknown,
          options: { contentType: string; upsert: boolean }
        ) => {
          uploads.push({
            key,
            contentType: options.contentType,
            upsert: options.upsert,
          });
          return { error: null };
        },
        createSignedUrl: async (key: string, ttl: number) => {
          signed.push([key, ttl]);
          return {
            data: { signedUrl: `https://cdn.test/${key}` },
            error: null,
          };
        },
        remove: async (keys: string[]) => {
          removed.push(keys);
          return { error: removeError };
        },
      }),
    },
  }),
}));

vi.mock('@/lib/invoices/gst-certificate-read', () => ({ readGstCertificate }));

vi.mock('@/lib/rate-limit', async (original) => ({
  ...(await original<typeof import('@/lib/rate-limit')>()),
  checkRateLimit,
}));

import { DELETE, GET, POST } from './route';

const DETAILS = {
  gstin: '29ABCDE1234F1ZW',
  pan: 'ABCDE1234F',
  state_code: '29',
  state_name: 'Karnataka',
  legal_name: 'Lakeview Property Consultants',
  address_lines: ['12, 4th Cross', 'Example Layout, Bengaluru'],
};

function upload(
  file: File | null = new File([new Uint8Array([1, 2, 3])], 'reg-06.pdf', {
    type: 'application/pdf',
  })
) {
  const body = new FormData();
  if (file) body.append('file', file);
  return POST(
    new Request('https://app.test/api/invoice-settings/gst-certificate', {
      method: 'POST',
      body,
    })
  );
}

beforeEach(() => {
  settings = {
    legal_name: 'Old Name',
    gstin: null,
    gst_certificate_path: null,
    gst_certificate_name: null,
    gst_certificate_mime_type: null,
    gst_certificate_uploaded_at: null,
    gst_certificate_details: null,
  };
  updates = [];
  uploads = [];
  signed = [];
  removed = [];
  roles = [];
  removeError = null;
  readGstCertificate.mockReset();
  readGstCertificate.mockResolvedValue({
    isCertificate: true,
    details: DETAILS,
  });
  checkRateLimit.mockReset();
  checkRateLimit.mockResolvedValue({ success: true });
});

describe('/api/invoice-settings/gst-certificate', () => {
  it('[INV-012] stores the certificate in the account folder and proposes its details', async () => {
    const response = await upload();
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(roles).toEqual(['admin']);
    expect(uploads).toEqual([
      {
        key: 'acc-1/gst-certificate',
        contentType: 'application/pdf',
        upsert: true,
      },
    ]);
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0]).sort()).toEqual([
      'gst_certificate_details',
      'gst_certificate_mime_type',
      'gst_certificate_name',
      'gst_certificate_path',
      'gst_certificate_uploaded_at',
    ]);
    expect(updates[0]).toMatchObject({
      gst_certificate_path: 'agency-documents/acc-1/gst-certificate',
      gst_certificate_name: 'reg-06.pdf',
      gst_certificate_mime_type: 'application/pdf',
      gst_certificate_details: DETAILS,
    });
    expect(settings.legal_name).toBe('Old Name');
    expect(settings.gstin).toBeNull();
    expect(json.data.read).toEqual({
      status: 'read',
      message: GST_CERTIFICATE_READ_MESSAGES.read,
    });
    expect(json.data.certificate).toMatchObject({
      url: 'https://cdn.test/acc-1/gst-certificate',
      name: 'reg-06.pdf',
      mime_type: 'application/pdf',
      details: DETAILS,
    });
    expect(signed).toEqual([['acc-1/gst-certificate', 300]]);
  });

  it('[INV-012] keeps the file when its details cannot be read', async () => {
    readGstCertificate.mockRejectedValue(new Error('model unavailable'));

    const json = await (await upload()).json();

    expect(uploads).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      gst_certificate_path: 'agency-documents/acc-1/gst-certificate',
      gst_certificate_details: null,
    });
    expect(json.data.read.status).toBe('unreadable');
  });

  it('[INV-012] keeps a file that is not a certificate and reads nothing from it', async () => {
    readGstCertificate.mockResolvedValue({ isCertificate: false, details: {} });

    const json = await (await upload()).json();

    expect(updates[0]).toMatchObject({ gst_certificate_details: null });
    expect(json.data.read.status).toBe('not_a_certificate');
  });

  it('[INV-012] stores without reading once the hourly reads are used up', async () => {
    checkRateLimit
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false });

    const json = await (await upload()).json();

    expect(checkRateLimit.mock.calls[1][0]).toBe('gstCertificateRead:acc-1');
    expect(readGstCertificate).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(1);
    expect(updates[0]).toMatchObject({ gst_certificate_details: null });
    expect(json.data.read.status).toBe('limit');
  });

  it('keeps only the file name, whatever path the upload carried', async () => {
    await upload(
      new File([new Uint8Array([1])], '..\\scans/reg\u0000-06.png', {
        type: 'image/png',
      })
    );
    expect(updates[0]).toMatchObject({
      gst_certificate_name: 'reg-06.png',
      gst_certificate_mime_type: 'image/png',
    });

    updates = [];
    await upload(
      new File([new Uint8Array([1])], 'gst%20reg%2F100%.pdf', {
        type: 'application/pdf',
      })
    );
    expect(updates[0]).toMatchObject({
      gst_certificate_name: 'gst%20reg%2F100%.pdf',
    });

    updates = [];
    await upload(
      new File([new Uint8Array([1])], 'gst%20reg.pdf', {
        type: 'application/pdf',
      })
    );
    expect(updates[0]).toMatchObject({ gst_certificate_name: 'gst reg.pdf' });
  });

  it('refuses a file of the wrong kind, too large, or missing', async () => {
    expect(
      (
        await upload(
          new File(['x'], 'cert.docx', { type: 'application/msword' })
        )
      ).status
    ).toBe(415);
    expect(
      (
        await upload(
          new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'cert.pdf', {
            type: 'application/pdf',
          })
        )
      ).status
    ).toBe(413);
    expect((await upload(null)).status).toBe(400);
    expect(uploads).toEqual([]);
    expect(updates).toEqual([]);
    expect(readGstCertificate).not.toHaveBeenCalled();
  });

  it('[INV-012] keeps certificates in a private bucket that is emptied with the workspace', () => {
    const migration = readFileSync(
      join(
        process.cwd(),
        'supabase/migrations/20270101073000_gst_certificate.sql'
      ),
      'utf8'
    );
    const declaration = migration.slice(
      migration.indexOf(`'${GST_CERTIFICATE_BUCKET}',`)
    );
    expect(declaration).toContain('FALSE');
    expect(declaration).not.toMatch(/\bTRUE\b/);
    expect(ACCOUNT_BUCKETS).toContain(GST_CERTIFICATE_BUCKET);
  });

  it('shows an admin the stored certificate through a short-lived link', async () => {
    settings = {
      ...settings,
      gst_certificate_path: 'agency-documents/acc-1/gst-certificate',
      gst_certificate_name: 'reg-06.pdf',
      gst_certificate_mime_type: 'application/pdf',
      gst_certificate_uploaded_at: '2027-01-01T06:00:00.000Z',
      gst_certificate_details: DETAILS,
    };

    expect(await (await GET()).json()).toEqual({
      data: {
        url: 'https://cdn.test/acc-1/gst-certificate',
        name: 'reg-06.pdf',
        mime_type: 'application/pdf',
        uploaded_at: '2027-01-01T06:00:00.000Z',
        details: DETAILS,
      },
    });
    expect(roles).toEqual(['admin']);
    expect(signed).toEqual([['acc-1/gst-certificate', 300]]);
  });

  it('removes the certificate, its details and its file', async () => {
    settings = {
      ...settings,
      gst_certificate_path: 'agency-documents/acc-1/gst-certificate',
      gst_certificate_details: DETAILS,
    };

    expect((await DELETE()).status).toBe(200);
    expect(updates).toEqual([
      {
        gst_certificate_path: null,
        gst_certificate_name: null,
        gst_certificate_mime_type: null,
        gst_certificate_uploaded_at: null,
        gst_certificate_details: null,
      },
    ]);
    expect(removed).toEqual([['acc-1/gst-certificate']]);
  });

  it('[INV-012] keeps the certificate on record when its file could not be deleted', async () => {
    settings = {
      ...settings,
      gst_certificate_path: 'agency-documents/acc-1/gst-certificate',
      gst_certificate_details: DETAILS,
    };
    removeError = { message: 'storage unavailable' };

    const response = await DELETE();

    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe('DELETE_FAILED');
    expect(removed).toEqual([['acc-1/gst-certificate']]);
    expect(updates).toEqual([]);
    expect(settings.gst_certificate_path).toBe(
      'agency-documents/acc-1/gst-certificate'
    );
  });

  it.each(foreignStoragePaths('agency-documents', 'acc-1'))(
    '[ACC-044] neither links to nor removes a file %s',
    async (_, path) => {
      settings = {
        ...settings,
        gst_certificate_path: path,
        gst_certificate_name: 'a.jpg',
        gst_certificate_details: DETAILS,
      };

      expect(await (await GET()).json()).toEqual({
        data: {
          url: null,
          name: null,
          mime_type: null,
          uploaded_at: null,
          details: null,
        },
      });
      expect((await DELETE()).status).toBe(200);
      expect(signed).toEqual([]);
      expect(removed).toEqual([]);
    }
  );
});
