import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFormDataPatch } from 'expo/src/winter/FormData';
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

const readBytes = vi.hoisted(() => vi.fn());
const files = vi.hoisted(() => new Map<string, { size: number }>());

vi.mock('./supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: 'token-1' } },
      }),
    },
  },
}));
vi.mock('./auth-store', () => ({ signOut: async () => {} }));
vi.mock('./env', () => ({ ENV: { apiBaseUrl: 'https://api.test' } }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}
    get exists() {
      return files.has(this.uri);
    }
    get size() {
      return files.get(this.uri)?.size ?? 0;
    }
    bytes = () => readBytes(this.uri);
  },
}));

import { uploadGstCertificate } from './gst-certificate-api';

describe('[INV-012] sending a GST certificate from the phone', () => {
  const uri = 'file:///cache/DocumentPicker/91ab';
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
  const picked = { uri, name: 'gst reg.pdf', mimeType: 'application/pdf' };
  const answer = {
    certificate: {
      url: 'https://cdn.test/acc-1/gst-certificate',
      name: 'gst reg.pdf',
      mime_type: 'application/pdf',
      uploaded_at: '2027-01-01T06:00:00.000Z',
      details: { gstin: '29ABCDE1234F1ZW' },
    },
    read: { status: 'read', message: 'Certificate saved.' },
  };
  const fetchMock = vi.fn();

  beforeEach(() => {
    class DeviceFormData {
      _parts: [string, unknown][] = [];
    }
    vi.stubGlobal(
      'FormData',
      installFormDataPatch(DeviceFormData as unknown as typeof FormData)
    );
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => Response.json({ data: answer }));
    readBytes.mockReset();
    readBytes.mockResolvedValue(pdf);
    files.clear();
    files.set(uri, { size: pdf.byteLength });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('builds a form the Expo network layer can encode and the route can read', async () => {
    await expect(uploadGstCertificate(picked)).resolves.toEqual(answer);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.test/api/invoice-settings/gst-certificate');
    expect(init.method).toBe('POST');
    const { body, boundary } = await convertFormDataAsync(init.body);
    vi.unstubAllGlobals();

    const form = (await new Response(body as BodyInit, {
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    }).formData()) as unknown as { get(name: string): unknown };
    const file = form.get('file') as File;
    expect(file).toBeInstanceOf(File);
    expect(decodeURIComponent(file.name)).toBe('gst reg.pdf');
    expect(file.type).toBe('application/pdf');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(pdf);
  });

  it.each([
    ['missing', null, 'application/pdf', 'pick it again'],
    ['oversized', 4 * 1024 * 1024 + 1, 'application/pdf', 'over 4 MB'],
    ['of the wrong kind', 10, 'image/heic', 'PDF or a JPEG'],
  ])(
    'refuses a file that is %s without reading or sending it',
    async (_label, size, mimeType, message) => {
      files.clear();
      if (size !== null) files.set(uri, { size });
      await expect(
        uploadGstCertificate({ ...picked, mimeType })
      ).rejects.toThrow(message);
      expect(readBytes).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});
