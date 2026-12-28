import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HELP_GUIDES, findHelpGuide } from './guides';

describe('help guides', () => {
  it.each(HELP_GUIDES.map((guide) => [guide.slug, guide.pdfPath]))(
    'publishes a PDF for %s',
    (_slug, pdfPath) => {
      const pdf = readFileSync(`public${pdfPath}`);
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  );

  it('keeps the WhatsApp handbook clear that Coexistence is not supported', () => {
    const guide = findHelpGuide('whatsapp-business-waba');
    expect(guide?.pdfPath).toBe('/guides/features/whatsapp-business-waba.pdf');

    const source = readFileSync(
      'docs/marketing/whatsapp-business-handbook.html',
      'utf8'
    ).replace(/\s+/g, ' ');
    expect(source).toContain('ConvoReal does not support this yet.');
  });
});
