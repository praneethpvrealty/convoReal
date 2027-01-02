import { createHash, createHmac } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { documentFileLinks, filesUnlocked } from './file-links';

const TOKEN = 'k'.repeat(48);
const OTHER_TOKEN = 'm'.repeat(48);
const SERVER_KEY = 'a1'.repeat(32);
const LISTING = { type: 'Villa', documents: ['property-documents/a/deed.pdf'] };

const request = (access_password?: string | null, id = 'req-1') => ({
  id,
  access_password,
});
const addressOf = (from: ReturnType<typeof request>, token = TOKEN) =>
  documentFileLinks(token, from, LISTING)[0].url;
const keyOf = (from: ReturnType<typeof request>, token = TOKEN) =>
  new URL(addressOf(from, token), 'http://localhost').searchParams.get('k');

beforeEach(() => vi.stubEnv('ENCRYPTION_KEY', SERVER_KEY));
afterEach(() => vi.unstubAllEnvs());

describe('[SAF-005] the key in a shared file address', () => {
  it('says nothing about the password, even to a holder of the server key', () => {
    const key = keyOf(request('8391'));
    expect(key).toMatch(/^[\w-]{43}$/);
    for (const password of ['8392', '483926', ' 8391 ', 'a longer phrase']) {
      expect(keyOf(request(password))).toBe(key);
    }
  });

  it('opens only the link it was given for', () => {
    const key = keyOf(request('8391'));
    expect(filesUnlocked(TOKEN, request('8391'), key)).toBe(true);
    expect(filesUnlocked(OTHER_TOKEN, request('8391'), key)).toBe(false);
    expect(filesUnlocked(TOKEN, request('8391', 'req-2'), key)).toBe(false);

    vi.stubEnv('ENCRYPTION_KEY', 'b2'.repeat(32));
    expect(filesUnlocked(TOKEN, request('8391'), key)).toBe(false);
  });

  it('cannot be made by someone who knows everything but the server key', () => {
    const messages = [
      TOKEN,
      '8391',
      `req-1:${TOKEN}`,
      `document-files:req-1:${TOKEN}`,
      'document-files:req-1:8391',
    ];
    const keys = ['', 'req-1', TOKEN, '8391', SERVER_KEY, Buffer.alloc(32)];
    for (const message of messages) {
      const guesses = [
        createHash('sha256').update(message).digest('base64url'),
        ...keys.map((key) =>
          createHmac('sha256', key).update(message).digest('base64url')
        ),
      ];
      for (const guess of guesses) {
        expect(filesUnlocked(TOKEN, request('8391'), guess)).toBe(false);
      }
    }
  });

  it.each([null, '', '8391', TOKEN, 'x', 'A'.repeat(43), 'A'.repeat(500)])(
    'refuses %j',
    (key) => {
      expect(filesUnlocked(TOKEN, request('8391'), key)).toBe(false);
    }
  );

  it.each(['', 'short', undefined])(
    'is neither given out nor accepted when the server key is %j',
    (serverKey) => {
      vi.stubEnv('ENCRYPTION_KEY', serverKey);
      expect(() => keyOf(request('8391'))).toThrow('ENCRYPTION_KEY');
      expect(() => filesUnlocked(TOKEN, request('8391'), 'x')).toThrow(
        'ENCRYPTION_KEY'
      );
    }
  );

  it.each([null, undefined, '', '   '])(
    'is not needed by a link whose stored password is %j',
    (password) => {
      vi.stubEnv('ENCRYPTION_KEY', '');
      expect(addressOf(request(password))).toBe(
        `/api/public/documents/${TOKEN}/0`
      );
      expect(filesUnlocked(TOKEN, request(password), null)).toBe(true);
    }
  );
});

it('[SAF-005] a password is only ever stored together with a new link', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => readFileSync(`src/${file}`, 'utf8'))
    .filter((source) => source.includes("from('property_document_requests')"));
  const passwordWrites = files.flatMap((source) =>
    [...source.matchAll(/\.(?:insert|update|upsert)\(\{[\s\S]*?\}\)/g)]
      .map(([write]) => write)
      .filter((write) => write.includes('access_password'))
  );
  expect(passwordWrites).toHaveLength(2);
  for (const write of passwordWrites) {
    expect(write).toMatch(/\bshare_token: shareToken\b/);
  }
});
