import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { documentFileLinks, filesUnlocked } from './file-links';

const TOKEN = 'k'.repeat(48);
const SERVER_KEY = 'a1'.repeat(32);
const LISTING = { type: 'Villa', documents: ['property-documents/a/deed.pdf'] };

const request = (access_password: string | null, id = 'req-1') => ({
  id,
  access_password,
});
const keyOf = (from: ReturnType<typeof request>) =>
  new URL(
    documentFileLinks(TOKEN, from, LISTING)[0].url,
    'http://localhost'
  ).searchParams.get('k');

beforeEach(() => vi.stubEnv('ENCRYPTION_KEY', SERVER_KEY));
afterEach(() => vi.unstubAllEnvs());

describe('[SAF-005] the key in a shared file address', () => {
  it('cannot be used to check a guess without the server key', () => {
    const key = keyOf(request('8391'));
    const message = 'document-files:req-1:8391';

    for (const known of [
      '',
      'req-1',
      TOKEN,
      '8391',
      SERVER_KEY,
      Buffer.alloc(32),
      Buffer.from('b2'.repeat(32), 'hex'),
    ]) {
      expect(
        createHmac('sha256', known).update(message).digest('base64url')
      ).not.toBe(key);
    }
    for (const text of ['8391', message, `req-1:8391`, `${TOKEN}:8391`]) {
      expect(createHash('sha256').update(text).digest('base64url')).not.toBe(
        key
      );
    }
    expect(
      createHmac('sha256', Buffer.from(SERVER_KEY, 'hex'))
        .update(message)
        .digest('base64url')
    ).toBe(key);
  });

  it('shows nothing of a password two links share', () => {
    expect(keyOf(request('8391', 'req-1'))).not.toBe(
      keyOf(request('8391', 'req-2'))
    );
  });

  it('opens only the link and the password it was given for', () => {
    const key = keyOf(request('8391'));
    expect(filesUnlocked(request(' 8391 '), key)).toBe(true);
    expect(filesUnlocked(request('8392'), key)).toBe(false);
    expect(filesUnlocked(request('8391', 'req-2'), key)).toBe(false);

    vi.stubEnv('ENCRYPTION_KEY', 'b2'.repeat(32));
    expect(filesUnlocked(request('8391'), key)).toBe(false);
  });

  it.each([null, '', '8391', 'x', 'A'.repeat(43), 'A'.repeat(500)])(
    'refuses %j as a key',
    (key) => {
      expect(filesUnlocked(request('8391'), key)).toBe(false);
    }
  );

  it.each(['', 'short', undefined])(
    'gives out and accepts nothing when the server key is %j',
    (serverKey) => {
      vi.stubEnv('ENCRYPTION_KEY', serverKey);
      expect(() => keyOf(request('8391'))).toThrow('ENCRYPTION_KEY');
      expect(() => filesUnlocked(request('8391'), 'x')).toThrow(
        'ENCRYPTION_KEY'
      );
    }
  );
});
