import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateJsonFromParts = vi.hoisted(() => vi.fn());

vi.mock('@/lib/ai/gemini', () => ({ generateJsonFromParts }));

import { readGstCertificate } from './gst-certificate-read';

const file = { buffer: new Uint8Array([1, 2, 3]), mimeType: 'application/pdf' };

beforeEach(() => {
  generateJsonFromParts.mockReset();
});

describe('readGstCertificate', () => {
  it('[INV-012] sends the file to the model and returns only checked fields', async () => {
    generateJsonFromParts.mockResolvedValue(
      '```json\n{"is_gst_certificate":true,"gstin":"29ABCDE1234F1ZW","legal_name":"Lakeview Property Consultants","pan":"ZZZZZ9999Z"}\n```'
    );

    expect(await readGstCertificate(file)).toEqual({
      isCertificate: true,
      details: {
        gstin: '29ABCDE1234F1ZW',
        pan: 'ABCDE1234F',
        state_code: '29',
        state_name: 'Karnataka',
        legal_name: 'Lakeview Property Consultants',
      },
    });
    const [parts, , opts] = generateJsonFromParts.mock.calls[0];
    expect(parts[0]).toEqual({
      inlineData: { mimeType: 'application/pdf', data: 'AQID' },
    });
    expect(opts).toEqual({ feature: 'gst_certificate_read' });
  });

  it('[INV-012] reports a file that is some other document', async () => {
    generateJsonFromParts.mockResolvedValue(
      '{"is_gst_certificate":false,"legal_name":"Lakeview Property Consultants"}'
    );
    expect(await readGstCertificate(file)).toEqual({
      isCertificate: false,
      details: {},
    });
  });

  it('returns no details when the model answers with something unusable', async () => {
    generateJsonFromParts.mockResolvedValue('sorry');
    expect(await readGstCertificate(file)).toEqual({
      isCertificate: true,
      details: {},
    });
  });
});
