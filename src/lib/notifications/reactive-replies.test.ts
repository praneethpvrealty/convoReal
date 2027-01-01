import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src');

function sources(path: string): string[] {
  const full = join(ROOT, path);
  if (statSync(full).isFile()) return [full];
  return readdirSync(full, { recursive: true })
    .map((name) => join(full, String(name)))
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'));
}

describe('[RDR-005] replies to a person who wrote in have no quiet hours', () => {
  it.each([
    'lib/whatsapp/meta-api-dispatcher.ts',
    'lib/whatsapp/webhook-handler.ts',
    'lib/whatsapp/serialized-inbound.ts',
    'lib/whatsapp/inbound/chain',
    'lib/ai',
    'lib/flows',
    'lib/automations',
    'lib/buyer/consent-ask.ts',
    'app/api/leads',
  ])('%s never reads them', (path) => {
    const files = sources(path);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(
        /notifications\/quiet-hours|buyerAlertHold|resolveQuietPeriod/
      );
    }
  });
});
