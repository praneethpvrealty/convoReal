import { generateJsonFromParts, type GeminiPart } from '@/lib/ai/gemini';

import { parseJsonResponse } from './document-extract';
import {
  sanitiseGstCertificate,
  type GstCertificateDetails,
} from './gst-certificate';

const INSTRUCTIONS = `
You are reading an Indian GST registration certificate (Form GST REG-06).
Return JSON with these keys where the document clearly shows them:
  is_gst_certificate  true when this is a GST registration certificate, false for any other document
  gstin               the 15-character Registration Number (GSTIN)
  legal_name          the Legal Name exactly as printed
  trade_name          the Trade Name, if one is printed
  address_lines       the Address of Principal Place of Business as an array of up to four lines, in the order printed, without field labels such as "Building No." or "Road/Street"
  pincode             the 6-digit PIN code of that address

Return ONLY valid JSON. Omit a key entirely rather than guessing: a
missing field is typed in one keystroke, a wrong one is printed on every
invoice. Do not infer, translate or tidy up what is written.`;

export async function readGstCertificate(input: {
  buffer: Uint8Array;
  mimeType: string;
}): Promise<{ isCertificate: boolean; details: GstCertificateDetails }> {
  const parts: GeminiPart[] = [
    {
      inlineData: {
        mimeType: input.mimeType,
        data: Buffer.from(input.buffer).toString('base64'),
      },
    },
    { text: 'Transcribe this certificate into the JSON described.' },
  ];

  const parsed = parseJsonResponse(
    await generateJsonFromParts(parts, INSTRUCTIONS, {
      feature: 'gst_certificate_read',
    })
  );
  const isCertificate =
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed as Record<string, unknown>).is_gst_certificate !== false;

  return { isCertificate, details: sanitiseGstCertificate(parsed) };
}
